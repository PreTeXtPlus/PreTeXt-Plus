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

  # Every served page is edited by splicing strings, never by parsing: public page views
  # all come through here, and parsing and re-serializing a large PreTeXt page on each
  # one is slow and rewrites bytes the author's build produced. All of it works on the
  # raw bytes (String#b) -- storage hands back binary, and every pattern and fragment
  # below is ASCII, so nothing has to guess the page's encoding.
  HEAD_OPEN = /<head\b[^>]*>/i
  BODY_OPEN = /<body\b[^>]*>/i
  # PreTeXt's own footer (pretext-html.xsl's file-wrap emits it on every page), which is
  # also how a page is recognized as PreTeXt output at all.
  PTX_FOOTER_OPEN = /<div\b[^>]*\bid=["']ptx-page-footer["'][^>]*>/i
  DIV_TAG = %r{<(/?)div\b[^>]*>}i
  # Any icon the page already declares -- PreTeXt writes one when a publication file sets
  # a favicon scheme -- which the app's own then leaves alone.
  ICON_LINK = /<link\b[^>]*\brel=["']?[^"'>]*\bicon\b/i


  private

    # `disposition: "attachment"` is how a single-file output (a PDF, a SCORM package) is
    # downloaded as itself rather than browsed. It redirects to storage like any other
    # non-html file, so a large package never occupies a web worker.
    #
    # `manage_url` marks the page as an author's private preview: it gets the banner,
    # linking there. A full URL when the page is served from another origin than the
    # project's own page.
    #
    # `permanent_since` is the date a public target was frozen (Target#permanent_at),
    # which the PreTeXt.Plus footer states.
    def serve_build_file(build, relative_path, disposition: "inline", manage_url: nil, permanent_since: nil)
      # The app's own files (PretextPlusFiles), answered ahead of the build's: a build
      # older than one of them lacks it, and a page refers to them relatively -- the same
      # page works published, previewed, or in the owner's view without knowing which.
      if (own = PretextPlusFiles.at_served_path(relative_path))
        return serve_pretext_plus_file(own)
      end

      file_data = cached_file_data(build, relative_path)
      raise ActiveRecord::RecordNotFound unless file_data

      if disposition == "attachment"
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "attachment")
      elsif file_data[:content_type] == "text/html"
        content = ActiveStorage::Blob.service.download(file_data[:blob_key])
        content = decorate_pretext_page(content, relative_path, permanent_since: permanent_since)
        content = insert_after_open_tag(content, BODY_OPEN, private_preview_banner(manage_url)) if manage_url
        send_data content, type: "text/html", disposition: "inline"
      else
        redirect_to_cdn_url blob_signed_url(file_data, disposition: "inline")
      end
    end

    # The PreTeXt.Plus attribution, a generator meta saying the same to machines, and the
    # PreTeXt.Plus favicon where the page names no icon of its own, on every PreTeXt page
    # we serve -- published, previewed, or opened by the owner. Any
    # other HTML (no PreTeXt footer) is passed through untouched.
    #
    # Only pages at the build's root: PreTeXt writes its pages there, flat, so anything
    # in a subfolder is something else (generated or author-supplied) and is left alone.
    # That is also what lets the footer and favicon reference the icon by a plain
    # relative path.
    # Judged by the path as requested, since that is what relative links resolve against.
    def decorate_pretext_page(html, relative_path, permanent_since: nil)
      html = html.b
      return html if relative_path.to_s.include?("/")
      return html unless html.match?(PTX_FOOTER_OPEN)

      head = +'<meta name="generator" content="PreTeXt.Plus">'
      unless html.match?(ICON_LINK)
        head << %(<link rel="icon" type="image/svg+xml" href="#{PretextPlusFiles.served_path("favicon.svg")}">)
      end
      html = insert_after_open_tag(html, HEAD_OPEN, head)
      insert_after_element(html, PTX_FOOTER_OPEN, pretext_plus_footer(permanent_since))
    end

    # Sits just after PreTeXt's footer rather than inside it, which is a flex row of logos
    # this would only disturb. Styled inline and namespaced so it looks the same over
    # whatever CSS the page ships, and restyles nothing of it.
    def pretext_plus_footer(permanent_since)
      app_root = root_url(**Rails.application.config.action_mailer.default_url_options)
      permanence = permanent_since &&
        " and permanently published on #{permanent_since.to_date.to_fs(:long)}"
      h = ERB::Util.method(:html_escape)

      "<style>" \
        ".ptxplus-footer{margin:0 auto;padding:12px 16px 24px;text-align:center;" \
        "font:13px/1.6 system-ui,sans-serif;color:#6b7280}" \
        ".ptxplus-footer a{color:inherit;text-decoration:underline}" \
        ".ptxplus-footer img{width:16px;height:16px;vertical-align:-3px;margin:0 2px}" \
        "</style>" \
        '<div class="ptxplus-footer">' \
        "<p style=\"margin:0\">This document was authored using " \
        "<a href=\"#{h.(app_root)}\"><img src=\"#{PretextPlusFiles.served_path("favicon.svg")}\" alt=\"\">PreTeXt.Plus</a>" \
        "#{h.(permanence)}.</p>" \
        '<p style="margin:0"><a href="mailto:abuse@pretext.plus">Report abuse</a></p>' \
        "</div>"
    end

    # Public, cacheable, and the same bytes for every build.
    def serve_pretext_plus_file(name)
      expires_in 1.day, public: true
      send_file PretextPlusFiles.public_file(name), disposition: "inline"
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

    # Right after the first tag matching `open_tag`, or nowhere if there is none. PreTeXt
    # writes a full document for every page, so a missing <head> or <body> means this is
    # not a page worth guessing about.
    def insert_after_open_tag(html, open_tag, fragment)
      html = html.b
      match = open_tag.match(html) or return html

      splice(html, match.end(0), fragment)
    end

    # Right after the element whose opening tag matches `open_tag` closes, found by
    # counting nested divs -- which is all PreTeXt's footer holds besides inline content.
    # An element that never closes is left alone.
    def insert_after_element(html, open_tag, fragment)
      html = html.b
      match = open_tag.match(html) or return html

      depth = 1
      position = match.end(0)
      while depth.positive?
        tag = DIV_TAG.match(html, position) or return html
        depth += tag[1].empty? ? 1 : -1
        position = tag.end(0)
      end
      splice(html, position, fragment)
    end

    def splice(html, position, fragment)
      html.byteslice(0, position) + fragment.b + html.byteslice(position..)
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
