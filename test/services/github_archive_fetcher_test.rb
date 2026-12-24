require "test_helper"

class GithubArchiveFetcherTest < ActiveSupport::TestCase
  URL = "https://codeload.github.com/PreTeXtBook/pretext/zip/HEAD".freeze

  # A fake Net::HTTPResponse supporting the block form of #read_body.
  def fake_response(chunks: [ "PK\x03\x04" ], code: "200", content_length: nil)
    response = Object.new
    response.define_singleton_method(:is_a?) { |klass| code == "200" && klass == Net::HTTPSuccess }
    response.define_singleton_method(:code) { code }
    response.define_singleton_method(:content_length) { content_length }
    response.define_singleton_method(:read_body) { |&block| chunks.each { |chunk| block.call(chunk) } }
    response
  end

  # Hands the block the fake response, recording what SsrfFilter was asked for.
  def stub_fetch(response, &test_block)
    calls = []
    fetch = lambda do |url, options = {}, &blk|
      calls << [ url, options ]
      blk.call(response)
    end
    SsrfFilter.stub(:get, fetch) { test_block.call(calls) }
  end

  def refuse_fetch(&test_block)
    SsrfFilter.stub(:get, ->(*, **, &_) { flunk "should not fetch" }, &test_block)
  end

  test "downloads a codeload archive without following redirects" do
    stub_fetch(fake_response(chunks: [ "PK\x03\x04", "rest" ])) do |calls|
      assert_equal "PK\x03\x04rest", GithubArchiveFetcher.call(URL)
      url, options = calls.sole
      assert_equal URL, url
      assert_equal 0, options[:max_redirects]
    end
  end

  test "accepts a ref with slashes and percent-encoding" do
    [
      "https://codeload.github.com/owner/repo/zip/feature/new-intro",
      "https://codeload.github.com/owner/my.repo/zip/release%2B1"
    ].each do |url|
      stub_fetch(fake_response) { assert_equal "PK\x03\x04", GithubArchiveFetcher.call(url) }
    end
  end

  test "refuses anything that is not a codeload archive URL" do
    [
      "https://github.com/PreTeXtBook/pretext/archive/HEAD.zip",
      "https://example.com/PreTeXtBook/pretext/zip/HEAD",
      "https://codeload.github.com.evil.example/a/b/zip/HEAD",
      "http://codeload.github.com/PreTeXtBook/pretext/zip/HEAD",
      "https://codeload.github.com/PreTeXtBook/pretext/zip/../../x",
      "https://codeload.github.com/PreTeXtBook/../zip/HEAD",
      "https://codeload.github.com/PreTeXtBook/pretext/zip/HEAD?x=1",
      "https://codeload.github.com/PreTeXtBook/pretext/tar.gz/HEAD",
      "https://codeload.github.com/PreTeXtBook/pretext/zip/",
      "https://user@codeload.github.com/PreTeXtBook/pretext/zip/HEAD",
      "",
      nil
    ].each do |url|
      refuse_fetch do
        error = assert_raises(GithubArchiveFetcher::FetchError, url.inspect) { GithubArchiveFetcher.call(url) }
        assert_equal "That isn't a GitHub repository download.", error.message
      end
    end
  end

  test "a missing or private repository says so" do
    stub_fetch(fake_response(code: "404")) do
      error = assert_raises(GithubArchiveFetcher::NotFoundError) { GithubArchiveFetcher.call(URL) }
      assert_equal GithubArchiveFetcher::NOT_FOUND, error.message
    end
  end

  test "another failure from GitHub asks the author to retry" do
    stub_fetch(fake_response(code: "502")) do
      error = assert_raises(GithubArchiveFetcher::FetchError) { GithubArchiveFetcher.call(URL) }
      assert_match(/try again/, error.message)
    end
  end

  test "stops reading once the archive is too large" do
    big = "x" * (GithubArchiveFetcher::MAX_BYTES / 2 + 1)
    stub_fetch(fake_response(chunks: [ big, big ])) do
      error = assert_raises(GithubArchiveFetcher::FetchError) { GithubArchiveFetcher.call(URL) }
      assert_match(/too large/, error.message)
    end
  end

  test "gives up on a download that is steady but too slow" do
    fetcher = GithubArchiveFetcher.new(URL)
    # The clock is read once at the start and once per chunk.
    times = [ 0, 1, GithubArchiveFetcher::DEADLINE_SECONDS + 1 ]
    stub_fetch(fake_response(chunks: %w[a b c])) do
      fetcher.stub(:monotonic_now, -> { times.shift }) do
        error = assert_raises(GithubArchiveFetcher::FetchError) { fetcher.call }
        assert_match(/took too long/, error.message)
      end
    end
    assert_empty times
  end

  test "its timeouts together stay below the wizard's own 60 seconds" do
    worst = GithubArchiveFetcher::DEADLINE_SECONDS + GithubArchiveFetcher::HTTP_OPTIONS[:read_timeout]
    assert_operator worst, :<, 60
    assert_equal 0, GithubArchiveFetcher::HTTP_OPTIONS[:max_retries]
  end

  test "a download shorter than its Content-Length is an error, not an archive" do
    stub_fetch(fake_response(chunks: [ "PK\x03\x04" ], content_length: 1000)) do
      error = assert_raises(GithubArchiveFetcher::FetchError) { GithubArchiveFetcher.call(URL) }
      assert_match(/interrupted/, error.message)
    end
  end

  test "a download matching its Content-Length is returned" do
    stub_fetch(fake_response(chunks: [ "PK\x03\x04", "rest" ], content_length: 8)) do |calls|
      assert_equal "PK\x03\x04rest", GithubArchiveFetcher.call(URL)
      # Otherwise Content-Length could be a gzipped size.
      assert_equal "identity", calls.sole.last[:headers]["Accept-Encoding"]
    end
  end

  test "a redirect or network failure is reported as unreachable" do
    [ SsrfFilter::TooManyRedirects, SocketError, Net::ReadTimeout ].each do |klass|
      SsrfFilter.stub(:get, ->(*, **, &_) { raise klass, "boom" }) do
        error = assert_raises(GithubArchiveFetcher::FetchError) { GithubArchiveFetcher.call(URL) }
        assert_match(/couldn't reach GitHub/, error.message)
      end
    end
  end
end
