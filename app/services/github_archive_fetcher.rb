require "ssrf_filter"

# Downloads a GitHub repository archive on behalf of the import wizard, which
# cannot fetch one itself: codeload.github.com only allows cross-origin reads
# from GitHub's own render host.
#
# The contract is @pretextbook/import's `fetchGithubArchive` (PreTeXtBook/
# pretext-tools#364): the wizard parses the author's link and sends a ready-made
# codeload URL, `https://codeload.github.com/<owner>/<repo>/zip/<ref>`. This
# class refuses every other URL and follows no redirects, so the endpoint can
# fetch nothing but a public GitHub archive. Unwrapping the archive's
# `<repo>-<ref>/` folder and picking out a subfolder happen in the browser.
class GithubArchiveFetcher
  class FetchError < StandardError; end

  # A repository with its images in it, which is the usual shape of a book.
  # Large enough for that, small enough that one request cannot tie up a
  # worker's memory for long.
  MAX_BYTES = 50.megabytes

  # Below the wizard's own 60s timeout (DEFAULT_GITHUB_ARCHIVE_TIMEOUT_MS), so
  # a slow download fails here with a message rather than as a bare abort.
  HTTP_OPTIONS = { open_timeout: 5, read_timeout: 45 }.freeze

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

    body = +""
    SsrfFilter.get(@url, http_options: HTTP_OPTIONS, max_redirects: 0) do |response|
      unless response.is_a?(Net::HTTPSuccess)
        Rails.logger.info("[GithubArchiveFetcher] #{@url} answered HTTP #{response.code}")
        raise FetchError, response.code.to_s == "404" ? NOT_FOUND :
          "GitHub couldn't provide that repository right now. Please try again."
      end

      response.read_body do |chunk|
        body << chunk
        if body.bytesize > MAX_BYTES
          raise FetchError, "That repository is too large to import (max #{MAX_BYTES / 1.megabyte} MB)."
        end
      end
    end

    body
  rescue SsrfFilter::Error, URI::InvalidURIError, SocketError, SystemCallError,
         Net::OpenTimeout, Net::ReadTimeout, IOError, OpenSSL::SSL::SSLError => e
    Rails.logger.info("[GithubArchiveFetcher] #{@url}: #{e.class}: #{e.message}")
    raise FetchError, "We couldn't reach GitHub. Please try again."
  end

  private
    def valid_url?
      CODELOAD_URL.match?(@url) &&
        @url.delete_prefix("https://").split("/").none? { |segment| segment.empty? || segment == "." || segment == ".." }
    end
end
