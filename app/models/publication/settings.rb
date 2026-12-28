module Publication
  # Resolves the three levels an option can be set at into the one value a build uses.
  #
  #   account defaults  ->  project  ->  output (target)
  #
  # Each level overrides the one above it per option, never wholesale: a project that sets
  # only a theme still inherits the account's chunking level. Each level stores publication
  # XML (Publication::Document); for the modal that resolves as a Hash#merge of what each
  # level's XML sets, and it stays exactly Hash#merge because "inherit" is an attribute --
  # and so a key -- that isn't there. A build merges the XML itself: see #documents.
  #
  # Built around a chain rather than three special cases so that the modal, which edits any
  # one of the three, has one thing to ask: what is set here, and what would it be if it
  # weren't?
  class Settings
    # What each level is called where an author reads it. Also the order of the chain.
    LEVELS = {
      "User" => "your account",
      "Project" => "this project",
      "Target" => "this output"
    }.freeze

    # The merged hash a build consumes. The one method the archive builder needs.
    def self.effective_for(owner)
      new(owner).effective
    end

    def initialize(owner)
      @owner = owner
    end

    attr_reader :owner

    # Every level from the account down to and including this one.
    def chain
      @chain ||= case owner
      when Target then [ owner.project.user, owner.project, owner ]
      when Project then [ owner.user, owner ]
      else [ owner ]
      end.compact
    end

    # The project this level belongs to -- itself, or a target's -- or nil for an account.
    def project
      case owner
      when Target then owner.project
      when Project then owner
      end
    end

    # A subscriber-only option is dropped here, not refused on save, so that a lapsed
    # subscription stops reaching the build without discarding what the author chose --
    # subscribing again brings it back.
    def effective
      @effective ||= chain.reduce({}) { |merged, level| merged.merge(permitted(level)) }
    end

    # Each level's publication XML, from the account down: what PublicationFileBuilder
    # merges into the file a build is handed. Parsed for the account at the top of the
    # chain, so a logo set without subscriber benefits is left out here as it is above.
    def documents
      @documents ||= chain.map { |level| level.publication_document(subscriber: subscriber?) }
    end

    # Text at one of the paths the modal writes a shared string to (LaTeX page geometry)
    # that this level wrote itself and the modal cannot read back into its fields -- or nil.
    # The fields over it are empty, and filling one in replaces it, so the modal says so.
    def unread_text(option)
      return nil unless option.text_part?

      text = owner.publication_document&.value_at(option.element, nil)
      text if text.present? && owner.publication_document.text_parts(option.element).empty?
    end

    # Whether this level's own value is one the modal could not have written: set in the
    # XML view, or kept from before the catalog stopped offering it. The modal shows it
    # rather than a control, because a control that cannot show a value submits a blank in
    # its place, and a blank means "take this out".
    def set_elsewhere?(option)
      value = own(option.key)
      value.present? && !option.permits?(value)
    end

    # What this level itself sets, if anything -- what the form's select should show as
    # chosen. Distinct from `effective`, which would show an inherited value as though the
    # author had chosen it here, and so turn every "inherit" into an override the first
    # time they saved anything.
    def own(key)
      owner.publication_settings[key.to_s]
    end

    # Whether this level itself has chosen "write the attribute empty" -- the state of the
    # checkbox beside the field, and the reason the field renders blank when it is on: what
    # is stored is a marker standing for the box, not text an author typed.
    def empty_chosen?(option)
      option.empty_allowed? && own(option.key) == Catalog::EMPTY_MARKER
    end

    # What this level's own value puts in a text field, which is nothing when what it holds
    # is the marker. Otherwise the field would show "(none)" as though it were typed, and
    # saving unchanged would turn it into a component by that name.
    def own_text(option)
      own(option.key) unless empty_chosen?(option)
    end

    # What this option would be if this level said nothing: the value and the name of the
    # level it comes from, or nil when nothing above sets it either. This is what lets the
    # blank choice read "Inherit — Salem (from your account)" instead of just "Inherit".
    def inherited(key)
      chain[0...-1].reverse_each do |level|
        value = level.publication_settings[key.to_s]
        return [ value, LEVELS[level.class.name] ] if value.present?
      end
      nil
    end

    # The choices to offer for one option, in this level's context. The single place the
    # modal asks, because two kinds of option cannot answer for themselves: a project's
    # images are not the catalog's to know, and a free number has no list at all.
    def choices_for(option)
      return project_file_choices(option.choices) if option.project_scoped?

      option.choices_for(document_type)
    end

    # The same, in the [label, value] order Rails' select helper takes -- and, for an option
    # whose list reads better under headings, nested as [heading, pairs], which is the shape
    # that helper draws as <optgroup>. A list of seventeen journals is the case for it:
    # the four publisher-wide styles are the ones to reach for when your own journal is not
    # there, and a flat alphabetical list buries them among the titles.
    #
    # A heading with nothing under it is dropped rather than drawn empty, which is also
    # what keeps this right for a document type that offers only some of the list.
    def select_choices_for(option)
      pairs = choices_for(option).map(&:reverse)
      return pairs unless option.grouped_choices?

      option.choice_groups.filter_map do |heading, values|
        under = pairs.select { |_, value| values.include?(value) }
        [ heading, under ] if under.any?
      end
    end

    # What a value reads as here. Falls through to the value itself for an image no longer
    # in the project -- better to show the filename that was chosen than to hide that
    # anything is set.
    def label_for(option, value)
      return choices_for(option).to_h[value] || value if option.project_scoped?

      option.label_for(value, document_type)
    end

    # Whether this level shows the option at all. The catalog answers for the document's
    # structure; the part it cannot answer is what a project holds.
    #
    # A project-scoped option turns on having a project, not on the project having
    # anything to offer yet: an author who has never made an EPUB should still find the
    # tab and learn that a cover is a thing they can set -- see unavailable_note, which is
    # what shows in place of an empty picker. The account level has no project at all, and
    # a cover is a particular image in a particular project, so it is genuinely absent
    # there rather than merely empty.
    def offers?(option)
      return false unless option.offered_for?(document_type)
      return project.present? if option.project_scoped?
      # A number to type and words to type are bounded by a range and a pattern, not by a
      # list, so there is nothing here that could come up empty.
      return true unless option.fixed_choices?

      choices_for(option).any?
    end

    # Whether this option is shown without a control because the account is not a
    # subscriber. Still shown, so an author learns the setting exists; the modal says
    # what it takes to use it.
    def subscriber_locked?(option)
      option.subscriber_only? && !subscriber?
    end

    # Why an option is showing with no control under it, or nil when it has one. The tab
    # earns its place by telling an author the setting exists, and there is nothing to
    # pick until the project has an image.
    def unavailable_note(option)
      return nil unless option.project_scoped? && choices_for(option).empty?

      kind = option.choices == Catalog::PROJECT_PDFS ? "a PDF" : "an image"
      "Upload #{kind} to this project's assets, and you can choose it here."
    end

    # The label an author reads for an inherited value: the option's own wording for it
    # ("A page per section"), not the raw attribute value ("1").
    def inherited_label(option)
      value, source = inherited(option.key)
      return nil if value.nil?

      "#{label_for(option, value)} (from #{source})"
    end

    # What PreTeXt does when no level has set the option. Vague unless the option knows
    # better: most defaults follow the document's own structure, and guessing at one in
    # the interface would be worse than saying so. An option that does know says so --
    # "PreTeXt's default (40 cells)" is the difference between an empty number field an
    # author can use and one they cannot.
    def fallback_label(option = nil)
      return "PreTeXt's default" if option&.default_label.blank?

      "#{option.default_note} (#{option.default_label})"
    end

    # What the select's empty choice says, which is: what happens if this level stays
    # silent. Naming the value being inherited, and where it comes from, is what stops an
    # author from setting the same theme at all three levels just to be sure.
    #
    # The account level has nothing above it, so there is nothing to inherit *from* and
    # the word would only confuse.
    def blank_choice_label(option)
      return fallback_label(option) if chain.one?

      "Inherit — #{inherited_label(option) || fallback_label(option)}"
    end

    # The same choice, worded to fit a table cell or a row of a disclosure: the value that
    # takes over, and nothing about where it comes from. Twenty selects across four columns
    # have no room for the sentence, and a select clipped mid-word tells an author less
    # than a short one that is true. The long form goes on the control's title, so hovering
    # still answers "from where?".
    def compact_blank_label(option)
      value, = inherited(option.key)
      reading = value ? label_for(option, value) : option.default_label
      return blank_choice_label(option) if reading.blank?

      chain.one? ? "Default — #{reading}" : "Inherit — #{reading}"
    end

    # What a text field shows while it is empty. The inherited value if there is one, so an
    # author sees what is actually in force; otherwise the shape of a good answer, which is
    # the more useful thing an empty margin field can say. Either way the control's title
    # carries blank_choice_label, which is the sentence neither of these has room for.
    def placeholder_for(option)
      value, = inherited(option.key)

      value.presence || option.hint
    end

    # Narrows what the modal offers. Document type bounds the level options; an output's
    # kind decides whether a theme is worth showing at all. Both are nil at levels that
    # have no such thing, which Catalog.for reads as "do not filter".
    # Memoized because every option asks: offers? checks it, and so do
    # choices_for and label_for, which is dozens of times per panel. The answer
    # is the root division's type (Project#structural_document_type), a query,
    # so it is worth reading once per modal rather than once per select.
    def document_type
      return @document_type if defined?(@document_type)

      @document_type = case owner
      when Target then owner.project.structural_document_type
      when Project then owner.structural_document_type
      end
    end

    def target_kind
      owner.kind if owner.is_a?(Target)
    end

    def options
      Catalog.for(document_type:, target_kind:).select { |option| offers?(option) }
    end

    # The modal's tabs, as [Family, its options]. Empty when this level has nothing to
    # offer at all -- a reveal.js output of a slideshow, say -- which the modal answers
    # with a sentence rather than an empty dialog.
    def families
      Catalog.families(document_type:, target_kind:).filter_map do |family, family_options|
        shown = family_options.select { |option| offers?(option) }
        [ family, shown ] if shown.any?
      end
    end

    # One thing a panel lays out: an option on its own, or a group's disclosure with the
    # options it holds.
    Section = Data.define(:option, :group, :options) do
      def self.for_option(option) = new(option:, group: nil, options: nil)
      def self.for_group(group, options) = new(option: nil, group:, options:)

      def group? = !group.nil?
    end

    # A panel's contents in the order they are drawn. One ordered list rather than "the
    # loose options, then the groups", because a group may belong beside the option it
    # elaborates: the numbering table goes under division numbering, which is the setting
    # an author is looking at when they want the rest of it.
    #
    # A group with nothing left to show -- every option in it dropped by document type --
    # is left out rather than rendered as an empty disclosure. So is a group whose anchor
    # this level does not offer: it falls to the end rather than disappearing, since a
    # disclosure with nowhere to sit is still a disclosure an author may want.
    def sections(options)
      loose, grouped = options.partition { |option| option.group.nil? }

      groups = Catalog::GROUPS.values.filter_map do |group|
        shown = grouped.select { |option| option.group == group.key }
        Section.for_group(group, shown) if shown.any?
      end

      anchored = groups.group_by { |section| section.group.after }
      placed = loose.flat_map do |option|
        [ Section.for_option(option), *anchored.delete(option.key) ]
      end

      placed + anchored.values.flatten
    end

    # Keyed to the account at the top of the chain -- the project's owner, like
    # Project#collaborator_limit, whoever opened the modal; or the account itself, whose
    # defaults a subscriber-only option like the logo link can be set among. Public because
    # a level's XML is read against it too: a logo set there is ignored without it.
    def subscriber?
      return @subscriber if defined?(@subscriber)

      @subscriber = chain.first&.has_subscriber_benefits? || false
    end

    # The file a build at this level is handed -- for the XML view's preview, which is
    # where an author checks what their output will get.
    def file_preview
      PublicationFileBuilder.from(self).to_xml
    end

    # Where the website that this level's output refers readers to is published, as
    # html/baseurl/@href wants it: absolute, and ending in a slash. nil when there is no
    # such address -- an account, a project with no website output (every slideshow), or
    # development, which has no published origin.
    #
    # Written whether or not that website is published yet. An author usually builds
    # before publishing, and the address will not change; without one PreTeXt still draws
    # the QR codes in a PDF, holding a bare filename that leads nowhere.
    def baseurl
      address = website&.published_url
      "#{address}/" if address
    end

    # This level's own XML, parsed, for the XML view to report on.
    def own_document
      owner.publication_document(subscriber: subscriber?)
    end

    protected

      # The components this level builds with, in no particular order; empty for the whole
      # document.
      def version_components
        effective["version"].to_s.split.sort
      end

    private

      # The website output whose pages stand behind this level's links: a website's own, and
      # for anything else -- a PDF, an EPUB, the project itself -- the best match among the
      # project's websites.
      #
      # The same version components come first, ahead of being published: a student PDF
      # must not send its readers to the instructor site because that one happened to be
      # published sooner, and an interactive the other version leaves out has no page there.
      # Then a published one, then the first the author listed.
      def website
        return nil if project.nil?
        return owner if target_site?(owner)

        project.targets.select(&:site?).each_with_index.min_by { |site, index|
          same = Settings.new(site).version_components == version_components
          [ same ? 0 : 1, site.published? ? 0 : 1, index ]
        }&.first
      end

      def target_site?(level)
        level.is_a?(Target) && level.site?
      end

      # The project's uploaded files of one kind, as [filename, title] -- the filename being the
      # asset's own name in the external directory (Content::AttachedFiles#external_filename), which is
      # what PreTeXt resolves an EPUB cover against, and what ProjectArchiveBuilder writes
      # it as.
      #
      # Empty at the account level, which has no project: the cover is a choice among a
      # particular project's images, so there is nothing to default across projects.
      #
      # `kind` is the option's choices -- PROJECT_IMAGES or PROJECT_PDFS -- which names the
      # content types to offer. Memoized per kind, since a panel asks once per option and
      # the PDF tab has two covers.
      def project_file_choices(kind)
        return [] if project.nil?

        accepts = Catalog::PROJECT_FILE_TYPES.fetch(kind)
        (@project_file_choices ||= {})[kind] ||=
          project.assets.with_attached_files.filter_map do |asset|
            next unless asset.file_attached? && accepts.call(asset.file.content_type.to_s)

            [ asset.external_filename, asset.title.presence || asset.ref ]
          end
      end

      # This level's own settings, less anything the account at the top of the chain is not
      # entitled to.
      def permitted(level)
        level.publication_settings.reject { |key, _| !subscriber? && Catalog.find(key)&.subscriber_only? }
      end


    def level_name
      LEVELS[owner.class.name]
    end
  end
end
