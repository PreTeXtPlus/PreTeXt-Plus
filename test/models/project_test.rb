require "test_helper"

class ProjectTest < ActiveSupport::TestCase
  test "belongs to user" do
    project = projects(:one)
    assert_equal users(:one), project.user
  end

  test "visibility defaults to private" do
    project = projects(:one)
    assert project.private_visibility?
  end

  test "publicly_listed scope returns only public-visibility projects" do
    assert_includes Project.publicly_listed, projects(:public_project)
    assert_not_includes Project.publicly_listed, projects(:one)
  end

  test "language defaults to en-US" do
    project = projects(:one)
    assert_equal "en-US", project.language
  end

  test "language accepts any supported code" do
    project = projects(:one)
    project.update!(language: "fr-CA")
    assert_equal "fr-CA", project.reload.language
  end

  test "setting a project private unpublishes all of its published targets" do
    project = projects(:public_project)
    target = targets(:public_project_web)
    assert target.published?

    project.update!(visibility: :private)

    assert_not target.reload.published?
  end

  test "setting a project private with nothing published is a no-op" do
    project = projects(:one)
    assert_no_changes -> { targets(:one_web).reload.published? } do
      project.update!(visibility: :private)
    end
  end

  test "leaving a project private does not re-run the unpublish sweep" do
    project = projects(:one)
    target = targets(:one_web)
    target.update_column(:published, true)

    project.update!(title: "Renamed")

    assert target.reload.published?
  end

  test "an existing root division's source can be updated without resending its ref" do
    project = projects(:one)
    division = project.root_division
    stub_build_server do
      project.update!(divisions_attributes: [ { id: division.id, source: "<section><title>Edited</title></section>" } ])
    end
    assert_equal "<section><title>Edited</title></section>", division.reload.source
  end

  test "renaming a division's ref keeps its UUID stable" do
    project = projects(:one)
    division = project.root_division
    original_id = division.id
    stub_build_server do
      project.update!(divisions_attributes: [ { id: original_id, ref: "new-xml-id" } ])
    end
    assert_equal original_id, division.reload.id
    assert_equal "new-xml-id", division.ref
  end

  # ---- structural_document_type ----
  #
  # The TOC lets an author switch a document between article and book on its root
  # division's own record, without ever resaving document_type (see
  # ProjectsController#project_params). This is what Publication::Settings reads
  # instead, so numbering options stay in step with the document the author is
  # actually looking at.

  test "structural_document_type follows the root division's type even though document_type does not" do
    project = projects(:one)
    assert_equal "article", project.document_type

    project.root_division.update!(division_type: "book")

    assert_equal "article", project.reload.document_type,
                 "document_type itself is untouched -- it is not on this axis"
    assert_equal "book", project.structural_document_type
  end

  # The type is a column, whatever markup style the root is written in -- there is no
  # second (or third) spelling of "book" to know about here.
  test "structural_document_type reads a latex-authored project the same way" do
    project = projects(:two)
    assert project.root_division.latex_source_format?

    project.root_division.update!(division_type: "book")

    assert_equal "book", project.reload.structural_document_type
  end

  test "structural_document_type falls back to document_type before there is a root" do
    project = Project.new(user: users(:one), document_type: :book)

    assert_equal "book", project.structural_document_type
  end

  # A project's default root is typed after its document type, so a new deck is
  # assembled as a <slideshow> from the start.
  test "a new project's root division takes the document type as its type" do
    project = Project.create!(user: users(:one), title: "Deck", document_type: :slideshow)

    assert_equal "slideshow", project.root_division.division_type
  end

  # ---- source_updated_at ----
  #
  # Regression tests for a confirmed bug: the editor saves through nested
  # divisions_attributes, and because no attribute on the projects row itself changes,
  # Rails never issues an UPDATE on the parent. So `updated_at` reported the last rename
  # rather than the last edit, and build staleness had no timestamp to compare against.

  test "editing a division through nested attributes bumps source_updated_at" do
    project = projects(:one)
    project.update_column(:source_updated_at, 3.days.ago)
    division = project.root_division

    stub_build_server do
      project.update!(divisions_attributes: [ { id: division.id, source: "<section><title>Edited</title></section>" } ])
    end

    assert_operator project.reload.source_updated_at, :>, 1.minute.ago
  end

  test "editing a division also fixes the mis-sorted updated_at" do
    project = projects(:one)
    project.update_column(:updated_at, 3.days.ago)
    division = project.root_division

    stub_build_server do
      project.update!(divisions_attributes: [ { id: division.id, source: "<section><title>Edited</title></section>" } ])
    end

    assert_operator project.reload.updated_at, :>, 1.minute.ago
  end

  test "changing an asset bumps source_updated_at" do
    project = projects(:one)
    project.update_column(:source_updated_at, 3.days.ago)

    contents(:authored_one).update!(source: "<p>new</p>")

    assert_operator project.reload.source_updated_at, :>, 1.minute.ago
  end

  test "changing the docinfo bumps source_updated_at" do
    project = projects(:one)
    project.update_column(:source_updated_at, 3.days.ago)

    project.update!(docinfo: "<docinfo><macros>\\newcommand{\\Z}{\\mathbb Z}</macros></docinfo>")

    assert_operator project.reload.source_updated_at, :>, 1.minute.ago
  end

  # The title goes to the builder, so renaming is an edit a build has not seen.
  test "renaming a project bumps source_updated_at" do
    project = projects(:one)
    project.update_column(:source_updated_at, 3.days.ago)

    project.update!(title: "A New Title")

    assert_operator project.reload.source_updated_at, :>, 1.minute.ago
  end

  test "changing a project's publication settings bumps source_updated_at" do
    project = projects(:one)
    project.update_column(:source_updated_at, 3.days.ago)

    project.update!(publication_settings: { "theme" => "salem" })

    assert_operator project.reload.source_updated_at, :>, 1.minute.ago
  end

  # The reason this is a separate column rather than a fix to updated_at: a description
  # change must not mark every built target stale.
  test "changing a project's description does not bump source_updated_at" do
    project = projects(:one)
    was = 3.days.ago.change(usec: 0)
    project.update_column(:source_updated_at, was)

    project.update!(description: "A new description")

    assert_equal was, project.reload.source_updated_at
  end

  # ---- default target ----

  test "a new project is created with a website target" do
    project = Project.create!(user: users(:one), title: "Fresh")

    assert_equal 1, project.targets.count
    target = project.targets.first
    assert_equal "Website", target.name
    assert_equal "website", target.slug
    assert_equal "website", target.kind
  end

  # A website builds fine from a deck, so this is about what greets the author rather
  # than about legality.
  test "a new slideshow is created with a reveal.js target instead" do
    project = Project.create!(user: users(:one), title: "Fresh Deck", document_type: :slideshow)

    assert_equal 1, project.targets.count
    target = project.targets.first
    assert_equal "Slides", target.name
    assert_equal "revealjs", target.kind
  end

  # The trap this guard exists for: Rails does not re-validate children when the parent
  # changes, so without an explicit check on Project a slideshow could become an article
  # while keeping a reveal.js target that can never build again.
  test "document_type cannot change out from under a target that depends on it" do
    project = projects(:slides)
    assert project.targets.any? { |t| t.kind == "revealjs" }

    assert_not project.update(document_type: :article)
    assert_match(/Slides/, project.errors[:document_type].to_sentence)
    assert_equal "slideshow", project.reload.document_type
  end

  test "document_type may change once nothing depends on it" do
    project = projects(:slides)
    project.targets.where(kind: "revealjs").destroy_all

    assert project.reload.update(document_type: :article)
  end

  test "an unrestricted target does not block a document_type change" do
    project = projects(:one)
    assert project.targets.any?

    assert project.update(document_type: :book)
  end

  test "full_dup copies target configuration but no build history" do
    original = projects(:two)
    assert original.targets.first.update(published: true)
    # two_web carries both denormalized pointers -- current_build_id (a success) and
    # latest_build_id (a later failure) -- so this exercises both.
    assert original.targets.first.latest_build_id.present?

    copy = original.full_dup(users(:one))
    assert copy.save

    assert_equal original.targets.map(&:name).sort, copy.targets.map(&:name).sort
    copy.targets.each do |target|
      assert_not target.published?, "a copy must not inherit the original's public URLs"
      assert_nil target.current_build_id
      # A stale latest_build_id would point a fresh target at a build that belongs to
      # the *original* project -- cancel, the log page, and everything else scoped to
      # this copy's project_id would 404 trying to find it.
      assert_nil target.latest_build_id
      assert_nil target.last_built_at
      assert_equal :never, target.state
      assert_empty target.builds
    end
  end

  # --- Templates ---

  test "templates scope returns only flagged projects" do
    assert_includes Project.templates, projects(:template)
    assert_not_includes Project.templates, projects(:one)
  end

  test "instantiate_from_template_for produces a non-template copy owned by the new user" do
    template = projects(:template)
    copy = template.instantiate_from_template_for(users(:one))
    stub_build_server { copy.save! }

    assert_equal users(:one), copy.user
    assert_not copy.is_template?
    assert_nil copy.template_description
    # Adds "generated from template"
    assert_equal "#{template.title} (generated from template)", copy.title
    assert_equal template.divisions.count, copy.divisions.count
  end

  # --- Collaboration ---

  # COLLAB PREVIEW CLEANUP (after Nov 1, 2026): unwrap the travel_to block.
  test "collaborator_limit follows the owner's subscription" do
    travel_to Project::COLLABORATION_PREVIEW_ENDS do
      assert_equal 1, projects(:one).collaborator_limit
      assert_equal Float::INFINITY, Project.new(user: users(:subscribed)).collaborator_limit
    end
  end

  # COLLAB PREVIEW CLEANUP (after Nov 1, 2026): delete this test.
  test "collaborator_limit is unlimited for everyone during the collaboration preview" do
    travel_to Project::COLLABORATION_PREVIEW_ENDS - 1.second do
      assert_equal Float::INFINITY, projects(:one).collaborator_limit
    end
  end

  test "editable_by? covers the owner and accepted collaborators only" do
    project = projects(:one)
    assert project.editable_by?(project.user)
    assert project.editable_by?(users(:two)) # fixture :accepted
    assert_not project.editable_by?(users(:subscribed))
    assert_not project.editable_by?(nil)

    # A pending invite does not grant editing.
    assert_not projects(:two).editable_by?(User.new(email: "invited@example.com"))
  end

  test "full_dup does not copy collaborations" do
    copy = projects(:one).full_dup(users(:subscribed))
    stub_build_server { copy.save! }
    assert_empty copy.collaborations
  end

  # --- Client-minted nested-attribute ids ---
  #
  # The collaborative editor mints a division's/asset's uuid itself so the
  # record exists in the shared document immediately, without waiting on a
  # round trip here. That makes creates arrive under ids Rails has never seen,
  # and destroys arrive more than once. Both used to raise RecordNotFound and
  # take the whole save down with them.

  test "a division sent under a client-minted id is created with that id" do
    project = projects(:one)
    id = SecureRandom.uuid

    stub_build_server do
      project.update!(divisions_attributes: [
        { id: id, ref: "minted-section", source: "<section><title>Minted</title></section>" }
      ])
    end

    division = project.divisions.find(id)
    assert_equal "minted-section", division.ref
    assert_equal "<section><title>Minted</title></section>", division.source
  end

  test "re-sending a client-minted division updates rather than duplicating it" do
    project = projects(:one)
    id = SecureRandom.uuid

    stub_build_server do
      project.update!(divisions_attributes: [ { id: id, ref: "minted-section", source: "<section/>" } ])
      project.reload.update!(divisions_attributes: [ { id: id, source: "<section><title>Again</title></section>" } ])
    end

    assert_equal 1, project.divisions.where(id: id).count
    assert_equal "<section><title>Again</title></section>", project.divisions.find(id).source
  end

  test "an asset sent under a client-minted id is created with that id" do
    project = projects(:one)
    id = SecureRandom.uuid

    stub_build_server do
      project.update!(assets_attributes: [
        { id: id, ref: "minted-asset", kind: "authored", title: "Minted", source: "<p>x</p>" }
      ])
    end

    asset = project.assets.find(id)
    assert_equal "minted-asset", asset.ref
    assert_equal "<p>x</p>", asset.source
  end

  test "destroying a division that is already gone is a no-op, not an error" do
    project = projects(:one)
    division = project.divisions.create!(ref: "doomed", source: "<section/>")

    stub_build_server do
      project.reload.update!(divisions_attributes: [ { id: division.id, _destroy: true } ])
      # The collaborator who removed it persisted that above; the session
      # leader's next bulk save re-sends it from the doc's tombstones.
      project.reload.update!(divisions_attributes: [ { id: division.id, _destroy: true } ])
    end

    assert_not project.divisions.exists?(division.id)
  end

  test "a new project with no divisions gets a default root" do
    project = Project.create!(user: users(:one), title: "Bare")

    assert_equal 1, project.divisions.count
    assert_equal "document", project.root_division.ref
  end

  test "a new project keeps the root it was given" do
    project = Project.create!(user: users(:one), title: "Given",
                              divisions_attributes: [ { ref: "main", is_root: true, source_format: :latex } ])

    assert_equal [ "main" ], project.divisions.pluck(:ref)
  end

  test "a new project cannot have two roots" do
    project = Project.new(user: users(:one), title: "Two",
                          divisions_attributes: [ { ref: "a", is_root: true }, { ref: "b", is_root: true } ])

    assert_not project.save
    assert_includes project.errors[:divisions], "must include exactly one root division"
  end

  test "a nested update cannot demote the root division" do
    project = projects(:one)
    root = project.root_division

    assert_not project.update(divisions_attributes: [ { id: root.id, is_root: false } ])
    assert root.reload.is_root?
  end

  test "a nested _destroy never removes the root division" do
    project = projects(:one)
    root = project.root_division

    stub_build_server do
      project.reload.update!(divisions_attributes: [ { id: root.id, _destroy: true } ])
      # The index-keyed hash a multipart form produces.
      project.reload.update!(divisions_attributes: { "0" => { "id" => root.id, "_destroy" => "1" } })
    end

    assert project.divisions.exists?(root.id)
  end

  test "destroying an asset that is already gone is a no-op, not an error" do
    project = projects(:one)
    asset = project.assets.create!(ref: "doomed-asset", kind: "authored", title: "Doomed")

    stub_build_server do
      project.reload.update!(assets_attributes: [ { id: asset.id, _destroy: true } ])
      project.reload.update!(assets_attributes: [ { id: asset.id, _destroy: true } ])
    end

    assert_not project.assets.exists?(asset.id)
  end

  # A destroy naming a row that never existed is dropped rather than turned into
  # a create: the tolerance is only ever allowed to *remove* work.
  test "destroying an id that never existed does not create a record" do
    project = projects(:one)
    before = project.divisions.count

    stub_build_server do
      project.update!(divisions_attributes: [ { id: SecureRandom.uuid, _destroy: true, ref: "ghost" } ])
    end

    assert_equal before, project.reload.divisions.count
  end

  # The one shape that does not arrive as an array: an asset upload, whose file
  # forces a multipart body (`project[assets_attributes][0][ref]`).
  test "index-keyed nested attributes are handled like an array" do
    project = projects(:one)
    id = SecureRandom.uuid

    stub_build_server do
      project.update!(assets_attributes: {
        "0" => { id: id, ref: "keyed-asset", kind: "authored", title: "Keyed" }
      })
    end

    assert_equal "keyed-asset", project.assets.find(id).ref
  end

  test "add_dictionary_word accepts words, including accented and hyphenated ones" do
    project = projects(:one)

    assert project.add_dictionary_word("Erdős")
    assert project.add_dictionary_word("well-ordering")
    assert project.add_dictionary_word("  Cauchy  ")

    assert_equal [ "Erdős", "well-ordering", "Cauchy" ], project.reload.dictionary_words
  end

  test "add_dictionary_word rejects anything that is not a word" do
    project = projects(:one)

    assert_not project.add_dictionary_word("sec-intro-3")
    assert_not project.add_dictionary_word("")
    assert_not project.add_dictionary_word("a" * (Project::MAX_DICTIONARY_WORD_LENGTH + 1))

    assert_empty project.reload.dictionary_words
  end

  test "add_dictionary_word ignores a word already stored, whatever its case" do
    project = projects(:one)
    project.add_dictionary_word("Cauchy")

    assert project.add_dictionary_word("cauchy")
    assert_equal [ "Cauchy" ], project.reload.dictionary_words
  end

  # The reason the append is done in SQL: a read-modify-write from two sessions
  # holding the same record loses one of the words.
  test "add_dictionary_word keeps words added concurrently from another session" do
    project = projects(:one)
    elsewhere = Project.find(project.id)

    project.add_dictionary_word("Cauchy")
    elsewhere.add_dictionary_word("Erdos")

    assert_equal [ "Cauchy", "Erdos" ], project.reload.dictionary_words
  end

  test "add_dictionary_word does not touch updated_at" do
    project = projects(:one)
    before = project.updated_at

    project.add_dictionary_word("Cauchy")

    assert_equal before, project.reload.updated_at
  end

  test "add_dictionary_word stops at the cap" do
    project = projects(:one)
    project.update_column(:dictionary_words, Array.new(Project::MAX_DICTIONARY_WORDS) { |i| "word#{i}" })

    assert project.add_dictionary_word("Cauchy")
    assert_not_includes project.reload.dictionary_words, "Cauchy"
  end

  test "transfer_ownership_to! hands the project to a collaborator and demotes the previous owner" do
    project = projects(:one) # owner: users(:one); collaborator: users(:two) (fixture :accepted)

    assert project.transfer_ownership_to!(users(:two))
    project.reload

    assert_equal users(:two), project.user
    assert_not project.collaborations.exists?(user: users(:two))
    demoted = project.collaborations.find_by!(user: users(:one))
    assert demoted.accepted?
    assert_equal users(:one).email, demoted.invited_email
  end

  test "transfer_ownership_to! moves the project's backups to the new owner" do
    project = projects(:one)
    users(:one).update!(admin: true)
    backup = ProjectBackup.new(project).rotate!

    assert project.transfer_ownership_to!(users(:two))

    assert_equal users(:two), backup.reload.user
  end

  test "transfer_ownership_to! is a no-op when handing the project to its current owner" do
    project = projects(:one)

    assert_not project.transfer_ownership_to!(users(:one))
    assert_equal users(:one), project.reload.user
  end

  test "transfer_ownership_to! returns false for a user who is not a collaborator" do
    project = projects(:one)

    assert_not project.transfer_ownership_to!(users(:subscribed))
    assert_equal users(:one), project.reload.user
  end

  test "transfer_ownership_to! succeeds even when it leaves the new owner over their own collaborator_limit" do
    travel_to Project::COLLABORATION_PREVIEW_ENDS # COLLAB PREVIEW CLEANUP (after Nov 1, 2026): delete this line.
    # A subscriber's project (uncapped) with five collaborators, including one
    # free-tier collaborator. Transferring to that free-tier user (cap 1) must
    # still succeed -- the swap doesn't grow the roster, it only changes whose
    # collaboration row is missing from it.
    project = Project.create!(user: users(:subscribed), title: "Team book")
    free_user = users(:one)
    project.collaborations.create!(user: free_user, invited_email: free_user.email, accepted_at: Time.current)
    4.times do |n|
      other = User.create!(name: "Collaborator #{n}", email: "collab#{n}@example.com",
                            password: "password123", confirmed_at: Time.current)
      project.collaborations.create!(user: other, invited_email: other.email, accepted_at: Time.current)
    end
    assert_equal 5, project.collaborations.count

    assert project.transfer_ownership_to!(free_user)
    project.reload

    assert_equal free_user, project.user
    assert_equal 1, project.collaborator_limit
    assert_equal 5, project.collaborations.count, "the swap should not have changed the roster size"
  end

  test "tryit's image is placed in its document, with a picture drawn from the source it has" do
    project = Project.tryit
    image = project.assets.sole

    assert_includes project.divisions.find(&:is_root).source, "{image}{#{image.ref}}"
    assert_predicate image, :generated_asset?
    assert_predicate image.short_description, :present?
    assert_equal Digest::SHA256.hexdigest(image.render_input(project.docinfo)), image.preview_input_digest,
      "The source of the try-it image has changed: draw app/assets/images/tryit/#{image.ref}.svg again " \
      "(see TRYIT_PREFIGURE_DIGEST in app/models/project.rb)"
  end

  test "tryit_json gives the editor its image as a saved project's is, with a file to show" do
    image = JSON.parse(Project.tryit.tryit_json)["assets"].sole

    assert_equal "my-prefigure", image["ref"]
    assert_equal "authored_asset", image["kind"]
    assert_equal "prefigure", image["source_format"]
    assert_match %r{\A/assets/tryit/my-prefigure.*\.svg\z}, image["path"]
    assert_equal image["path"], image["thumbnail_path"]
  end
end
