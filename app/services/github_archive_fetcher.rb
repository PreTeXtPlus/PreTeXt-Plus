require "ssrf_filter"

# Downloads a GitHub repository archive on behalf of the import wizard, which
# cannot fetch one itself: codeload.github.com only allows cross-origin reads
# from GitHub's own render host.
#
# The contract is @pretextbook/import's `fetchGithubArchive`:
# the wizard parses the author's link and sends a ready-made
# codeload URL, `https://codeload.github.com/<owner>/<repo>/zip/<ref>`. This
# class refuses every other URL and follows no redirects, so the endpoint can
# fetch nothing but a public GitHub archive. Unwrapping the archive's
# `<repo>-<ref>/` folder and picking out a subfolder happen in the browser.
class GithubArchiveFetcher
  class FetchError < StandardError; end
  # GitHub answered 404. Told apart so the controller can pass the 404 on.
  class NotFoundError < FetchError; end

  # A repository with its images in it, which is the usual shape of a book.
  # Large enough for that, small enough that one request cannot tie up a
  # worker's memory for long.
  MAX_BYTES = 50.megabytes

  # `read_timeout` bounds each read, not the download, so a slow but steady
  # transfer needs a deadline of its own. It is checked as data arrives, so the
  # worst case is the two together: kept below the wizard's own 60s timeout
  # (DEFAULT_GITHUB_ARCHIVE_TIMEOUT_MS), so a slow download fails here with a
  # message and does not outlive the page waiting for it. No retries, because
  # Net::HTTP's automatic one would start the read timeout over.
  DEADLINE_SECONDS = 35
  HTTP_OPTIONS = { open_timeout: 5, read_timeout: 20, max_retries: 0 }.freeze

  # Stops Net::HTTP asking for gzip, which would make Content-Length the
  # compressed size rather than the number of bytes we read.
  HEADERS = { "Accept-Encoding" => "identity" }.freeze

  # owner / repo / "zip" / ref. Owner and repo names are GitHub's own alphabet;
  # the ref may contain `/` and arrives percent-encoded, but never a query or a
  # fragment (and `valid_url?` rules out `.` and `..` segments).
  CODELOAD_URL = %r{\Ahttps://codeload\.github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/zip/[A-Za-z0-9_.%/-]+\z}

  NOT_FOUND = "GitHub has no such repository or branch, or the repository is private.".freeze

  def self.call(url)
    new(url).call
  end

  def initialize(url)
    @url = url.to_s
  end

  # Returns the archive's bytes. FetchError messages are shown to the author as
  # they are, so details (a status code, a socket error) go to the log instead.
  def call
    raise FetchError, "That isn't a GitHub repository download." unless valid_url?

    deadline = monotonic_now + DEADLINE_SECONDS
    body = +""
    SsrfFilter.get(@url, headers: HEADERS, http_options: HTTP_OPTIONS, max_redirects: 0) do |response|
      unless response.is_a?(Net::HTTPSuccess)
        Rails.logger.info("[GithubArchiveFetcher] #{@url} answered HTTP #{response.code}")
        raise NotFoundError, NOT_FOUND if response.code.to_s == "404"
        raise FetchError, "GitHub couldn't provide that repository right now. Please try again."
      end

      response.read_body do |chunk|
        body << chunk
        if body.bytesize > MAX_BYTES
          raise FetchError, "That repository is too large to import (max #{MAX_BYTES / 1.megabyte} MB)."
        end
        if monotonic_now > deadline
          raise FetchError, "Downloading that repository from GitHub took too long. Please try again."
        end
      end

      # Net::HTTP does not complain when a connection closes short of its
      # Content-Length. (A chunked response cut short raises EOFError.)
      expected = response.content_length
      if expected && body.bytesize != expected
        Rails.logger.info("[GithubArchiveFetcher] #{@url}: got #{body.bytesize} of #{expected} bytes")
        raise FetchError, "The download from GitHub was interrupted. Please try again."
      end
    end

    body
  rescue SsrfFilter::Error, URI::InvalidURIError, SocketError, SystemCallError,
         Net::OpenTimeout, Net::ReadTimeout, IOError, OpenSSL::SSL::SSLError => e
    Rails.logger.info("[GithubArchiveFetcher] #{@url}: #{e.class}: #{e.message}")
    raise FetchError, "We couldn't reach GitHub. Please try again."
  end

  private
    def monotonic_now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def valid_url?
      CODELOAD_URL.match?(@url) &&
        @url.delete_prefix("https://").split("/").none? { |segment| segment.empty? || segment == "." || segment == ".." }
    end
end
