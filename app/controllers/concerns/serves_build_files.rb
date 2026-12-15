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


  private

    # `disposition: "attachment"` is how a single-file output (a PDF, a SCORM package) is
    # downloaded as itself rather than browsed. It redirects to storage like any other
    # non-html file, so a large package never occupies a web worker.
    #
    # `manage_url` marks the page as an author's private preview: it gets the banner,
    # linking there. A full URL when the page is served from another origin than the
    # project's own page.
    #
    # `permanent_since` is the date a public target was frozen (Target#permanent_at): its
    # pages get the (?) badge that says so.
    def serve_build_file(build, relative_path, disposition: "inline", manage_url: nil, permanent_since: nil)
      file_data = cached_file_data(build, relative_path)
      raise ActiveRecord::RecordNotFound unless file_data

      if disposition == "attachment"
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "attachment")
      elsif file_data[:content_type] == "text/html"
        content = ActiveStorage::Blob.service.download(file_data[:blob_key])
        content = inject_into_body(content, private_preview_banner(manage_url), prepend: true) if manage_url
        content = inject_into_body(content, permanent_badge(permanent_since)) if permanent_since
        send_data content, type: "text/html", disposition: "inline"
      else
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "inline")
      end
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

    # A small fixed (?) in the lower-right of every page of a permanent output, whose
    # tooltip dates the freeze. Everything is inline and namespaced, because it has to
    # look the same over whatever CSS the built page ships, and must not restyle it.
    # Focusable, so a tap or Tab opens it too; aria-label carries it for screen readers.
    def permanent_badge(permanent_since)
      note = ERB::Util.html_escape(
        "This document was published permanently on PreTeXt.Plus on #{permanent_since.to_date.to_fs(:long)}."
      )
      "<style>" \
        ".ptxplus-permanent{position:fixed;right:12px;bottom:12px;z-index:2147483647;" \
        "font:12px/1.4 system-ui,sans-serif}" \
        ".ptxplus-permanent>span:first-child{display:flex;align-items:center;justify-content:center;" \
        "width:24px;height:24px;border-radius:50%;background:#4e6172;color:#fff;font-weight:700;" \
        "cursor:help;opacity:.75;box-shadow:0 1px 3px rgba(0,0,0,.3)}" \
        ".ptxplus-permanent>span:last-child{display:none;position:absolute;right:0;bottom:32px;" \
        "width:max-content;max-width:min(260px,calc(100vw - 24px));padding:6px 10px;border-radius:6px;" \
        "background:#1f2937;color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.3)}" \
        ".ptxplus-permanent:hover>span:first-child,.ptxplus-permanent:focus>span:first-child{opacity:1}" \
        ".ptxplus-permanent:hover>span:last-child,.ptxplus-permanent:focus>span:last-child{display:block}" \
        "@media print{.ptxplus-permanent{display:none!important}}" \
        "</style>" \
        "<div class=\"ptxplus-permanent\" tabindex=\"0\" role=\"note\" aria-label=\"#{note}\">" \
        "<span aria-hidden=\"true\">?</span><span aria-hidden=\"true\">#{note}</span>" \
        "</div>"
    end

    # Nokogiri's HTML5 parser always resolves a real <body> to insert into -- even for a
    # bodyless fragment, which build output can be (see the fixtures) -- so there is no
    # separate fallback path to maintain the way a regex against "<body>" would need.
    def inject_into_body(html, fragment, prepend: false)
      doc = Nokogiri::HTML5(html)
      body = doc.at_css("body")
      node = Nokogiri::HTML5.fragment(fragment)
      prepend ? body&.prepend_child(node) : body&.add_child(node)
      doc.to_html
    end

    def cached_file_data(build, path, reattempt = true)
      candidate_paths(path).each do |candidate|
        data = Rails.cache.read(file_cache_key(build, candidate))
        return data if data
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
