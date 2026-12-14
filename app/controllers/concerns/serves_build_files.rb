# Serving one file out of a finished build's output.
#
# Shared by BuildFilesController (owner-facing, addressed by build id) and
# PublishedController (public, addressed by project + target slug). Both resolve a
# request path against the same stored BuildFiles and hand back the same bytes; only
# how they decide *which* build, and who may see it, differs.
module ServesBuildFiles
  extend ActiveSupport::Concern

  # Rails forces SVGs to download rather than display inline by default, since an SVG
  # can carry a <script> (a stored-XSS precaution) -- see Content::INLINE_OVERRIDE_CONTENT_TYPES
  # for the same override applied to uploaded assets. Build output already runs
  # unrestricted author JavaScript inline (the html branch below, and the whole point of
  # PublishedController), so an embedded SVG's script is no new capability; without this,
  # an <img src="diagram.svg"> in built output downloads instead of rendering.
  INLINE_OVERRIDE_CONTENT_TYPES = %w[ image/svg+xml ].freeze

  # Author pages: the pages in a build where an author's script runs, as against
  # PreTeXt's own pages of the book, which carry none of it. They are an interactive's
  # page (PreTeXt writes one per `<interactive platform>`, `<id>-if.html`, beside the
  # book's pages, and frames it from the book), and anything a browser would run that
  # sits in the external or generated directory: a project file named `.html`, an SVG
  # with a `<script>`, an Asymptote or Sage page. Anyone can publish here, so each of
  # these is, potentially, a page on our domain that sends a student to a phishing site
  # the moment it opens. See docs/build-targets.md.
  ACTIVE_CONTENT_TYPES = %w[ text/html application/xhtml+xml image/svg+xml text/xml application/xml ].freeze
  AUTHOR_DIRECTORIES = %w[ external/ generated/ ].freeze
  INTERACTIVE_PAGE_SUFFIX = "-if.html".freeze

  # An author page opened on its own -- a link straight to it, typed or clicked: shown,
  # but nothing runs, nothing submits, and nothing navigates, a `<meta http-equiv=
  # "refresh">` included (measured in Chromium). It has no business being opened like
  # this, but it is a file in a public build, so it is shown rather than hidden.
  INERT_SANDBOX = "sandbox".freeze

  # An author page framed from the frames origin. Its own origin -- not the book's, so it
  # cannot reach into the book page, and real, so GeoGebra's loader and localStorage
  # work -- and no `allow-top-navigation`, so neither a script nor a link nor a form can
  # send the reader's tab anywhere. The rest is what an interactive may reasonably do.
  FRAME_SANDBOX = "sandbox allow-scripts allow-same-origin allow-forms allow-modals allow-downloads " \
    "allow-popups allow-popups-to-escape-sandbox allow-presentation".freeze

  # Sec-Fetch-Dest values that mean "this will be shown in a frame of a page".
  FRAMED_DESTINATIONS = %w[ iframe frame embed object ].freeze


  private

    # `disposition: "attachment"` is how a single-file output (a PDF, a SCORM package) is
    # downloaded as itself rather than browsed. It redirects to storage like any other
    # non-html file, so a large package never occupies a web worker.
    #
    # `manage_url` marks the page as an author's private preview: it gets the banner,
    # linking there. A full URL when the page is served from another origin than the
    # project's own page.
    def serve_build_file(build, relative_path, disposition: "inline", manage_url: nil)
      file_data = cached_file_data(build, relative_path)
      raise ActiveRecord::RecordNotFound unless file_data

      author_page = author_page?(file_data)
      # The same URL is answered differently for a frame, a tab and an <img>.
      append_vary("Sec-Fetch-Dest") if author_page

      if disposition == "attachment"
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "attachment")
      elsif author_page && fetch_destination == "document"
        send_author_page(file_data, INERT_SANDBOX)
      elsif author_page && framed_request? && (origin = frames_origin)
        serve_framed_author_page(file_data, origin)
      elsif file_data[:content_type] == "text/html"
        content = ActiveStorage::Blob.service.download(file_data[:blob_key])
        content = inject_private_preview_banner(content, manage_url) if manage_url
        send_data content, type: "text/html", disposition: "inline"
      else
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "inline")
      end
    end

    # By the path it was stored under, never the one asked for.
    #
    # Named, not read: a division whose ref ends in `-if` has a book page that would be
    # taken for an interactive's, and opened on its own it would show with PreTeXt's
    # scripts off.
    def author_page?(file_data)
      path = file_data[:path].to_s
      ACTIVE_CONTENT_TYPES.include?(file_data[:content_type]) &&
        (File.basename(path).end_with?(INTERACTIVE_PAGE_SUFFIX) || AUTHOR_DIRECTORIES.any? { |dir| path.start_with?(dir) })
    end

    # What the browser will do with the response (Fetch Metadata): "document" for a
    # page opened in a tab, "iframe" for a frame, "image" for an <img>, "empty" for a
    # script's fetch(). Sent by Chrome, Firefox and Safari 16.4 on; absent from older
    # browsers.
    def fetch_destination
      request.headers["Sec-Fetch-Dest"].presence
    end

    # A frame, or a browser too old to say. Such a browser is given the frame's answer,
    # so its interactives keep working; it is also the one case where a link straight to
    # an author page still runs it (sandboxed, on the frames origin).
    def framed_request?
      dest = fetch_destination
      dest.nil? || FRAMED_DESTINATIONS.include?(dest)
    end

    # The origin author pages are framed from, when there is one (production only, once
    # its DNS exists). Without it a framed author page is served here, as it always was.
    # Only beside a published origin, as the routes mount it.
    def frames_origin
      config = Rails.application.config.x
      config.frames_url_options.presence if config.published_url_options.presence
    end

    # On the frames origin, the page itself, sandboxed. Anywhere else, a redirect to the
    # same path there: the frame follows it, and the page's relative URLs (its scripts,
    # `external/…`) resolve against the frames origin, which serves the same build. So
    # the build is not rewritten -- the page is where PreTeXt put it.
    def serve_framed_author_page(file_data, origin)
      if request.host == origin[:host]
        # Framed by the published origin, a page on another.
        response.headers.except!("X-Frame-Options")
        response.headers["X-Robots-Tag"] = "noindex"
        send_author_page(file_data, FRAME_SANDBOX)
      else
        # A private preview's token is in the path; the redirect must not outlive it.
        response.headers["Cache-Control"] = "no-store"
        redirect_to ActionDispatch::Http::URL.full_url_for(**origin.to_h.symbolize_keys, path: request.original_fullpath),
          status: :found, allow_other_host: true
      end
    end

    # Sent from here, even an SVG, because the sandbox is a response header and storage
    # would not send it.
    def send_author_page(file_data, sandbox)
      response.headers["Content-Security-Policy"] = sandbox
      response.headers["X-Content-Type-Options"] = "nosniff"
      send_data ActiveStorage::Blob.service.download(file_data[:blob_key]),
        type: file_data[:content_type], disposition: "inline"
    end

    def append_vary(header)
      response.headers["Vary"] = [ response.headers["Vary"].presence, header ].compact.join(", ")
    end

    # A fixed banner survives whatever CSS the built page ships, so a private preview can
    # never be mistaken for the finished public site while it's open in a tab.
    #
    # "Won't keep working", not "won't work": on the published origin the link carries
    # its own short-lived permission (BuildPreviewsController), so for that long it
    # opens for whoever has it.
    def private_preview_banner(manage_url)
      (
        "<style>@media print { .no-print { display: none !important; }}</style>" \
        '<div class="no-print" style="background:#4e6172;color:#aad4f9;font:14px/1.4 sans-serif;' \
        'text-align:center;padding:8px 12px;">' \
        "This private preview is only available to authors. This link won't keep working for anyone else. " \
        "<a href='#{ERB::Util.html_escape(manage_url)}' style='color:#fff'>[Manage project]</a>" \
        "</div>"
      ).freeze
    end

    # Nokogiri's HTML5 parser always resolves a real <body> to prepend into -- even for a
    # bodyless fragment, which build output can be (see the fixtures) -- so there is no
    # separate fallback path to maintain the way a regex against "<body>" would need.
    def inject_private_preview_banner(html, manage_url)
      doc = Nokogiri::HTML5(html)
      doc.at_css("body")&.prepend_child(Nokogiri::HTML5.fragment(private_preview_banner(manage_url)))
      doc.to_html
    end

    # With `path`, the stored path the request matched.
    def cached_file_data(build, path, reattempt = true)
      candidate_paths(path).each do |candidate|
        data = Rails.cache.read(file_cache_key(build, candidate))
        return data.merge(path: candidate) if data
      end

      return nil unless reattempt

      populate_build_file_cache(build)
      cached_file_data(build, path, false)
    end

    # PreTeXt emits links in several shapes ("chapter", "chapter.html", a directory), so
    # a request path is matched against each plausible spelling before giving up. Note
    # this only ever *matches* stored relative_paths -- a traversal like "../secret"
    # simply fails to match rather than escaping anywhere.
    def candidate_paths(path)
      path.blank? ?
        [ "index.html" ] :
        [ path, path.sub(/\.[^.]+\z/, ""), "#{path}.html", "#{path}/index.html" ]
    end

    def file_cache_key(build, relative_path)
      "build/#{build.id}/file/#{relative_path}"
    end

    # Only stable attributes are cached -- never a signed URL. A signed URL is only
    # valid for ActiveStorage.service_urls_expire_in (5 minutes by default), but this
    # cache entry itself lives far longer (indefinitely, until evicted), so a URL baked
    # in at population time would go on being handed out -- and failing storage with
    # "Request has expired" -- long after it stopped working. blob_signed_url mints a
    # fresh one on every request instead.
    def populate_build_file_cache(build)
      build.build_files.with_attached_blob.each do |bf|
        next unless bf.blob.attached?

        Rails.cache.write(
          file_cache_key(build, bf.relative_path),
          {
            content_type: bf.blob.content_type,
            filename: bf.blob.filename.to_s,
            blob_key: bf.blob.key
          },
          unless_exist: true
        )
      end
    end

    # Signs a URL straight from the cached key/filename/content_type, via an unpersisted
    # Blob -- key/filename/content_type are plain attributes, so #url needs no query
    # beyond the cache read that supplied them.
    #
    # #url is called directly (as Content::AttachedFiles#url does) rather than going through
    # rails_blob_url, whose redirect route would land on the app's own host -- one hop
    # too many for redirect_to_cdn_url to rewrite to the Spaces CDN subdomain.
    def blob_signed_url(file_data, disposition:)
      blob = ActiveStorage::Blob.new(key: file_data[:blob_key], filename: file_data[:filename],
        content_type: file_data[:content_type])

      # Bypasses Blob#url's forced-binary/forced-attachment logic for content types in
      # INLINE_OVERRIDE_CONTENT_TYPES, the same way Content::AttachedFiles#url does for uploaded assets --
      # but only when inline was actually requested, so an explicit "attachment" for one
      # of these types (still forced attachment by Blob#url below) is unaffected.
      if disposition == "inline" && INLINE_OVERRIDE_CONTENT_TYPES.include?(blob.content_type)
        return blob.service.url(blob.key, expires_in: ActiveStorage.service_urls_expire_in,
          filename: blob.filename, content_type: blob.content_type, disposition: :inline)
      end

      blob.url(disposition: disposition)
    end
end
