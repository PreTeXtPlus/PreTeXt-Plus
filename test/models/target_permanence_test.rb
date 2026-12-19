require "test_helper"

# Permanence is a promise to whoever holds a public link: the output keeps serving one
# build, forever, until the whole output is removed. These pin every way it could quietly
# be walked back.
class TargetPermanenceTest < ActiveSupport::TestCase
  setup do
    @project = projects(:public_project)
    @target = targets(:public_project_web)
    @older = @target.builds.create!(status: :success, created_at: 2.days.ago)
    @live = @target.builds.create!(status: :success, created_at: 1.day.ago)
    @target.reload
  end

  test "is eligible only when published with a settled live build" do
    assert @target.permanent_eligible?

    @target.update!(published: false)
    assert_not @target.permanent_eligible?

    @target.update!(published: true)
    @target.builds.create!(status: :in_progress)
    assert_not @target.reload.permanent_eligible?
  end

  test "make_permanent! keeps only the live build" do
    @target.make_permanent!

    assert @target.reload.permanent?
    assert_equal [ @live.id ], @target.builds.ids
    assert_equal @live.id, @target.current_build_id
    assert_equal @live.id, @target.latest_build_id
  end

  test "a permanent target is never out of date nor a bulk-build candidate" do
    @target.make_permanent!
    @project.update_column(:source_updated_at, 1.minute.from_now)

    assert_equal :permanent, @target.reload.state
    assert_empty Target.bulk_build_candidates([ @target ])
  end

  test "can't be unpublished or made impermanent" do
    @target.make_permanent!

    assert_not @target.update(published: false)
    assert_not @target.reload.update(permanent_at: nil)
  end

  test "refuses new builds and keeps its live build" do
    @target.make_permanent!

    build = @target.builds.new(status: :pending)
    assert_not build.save

    assert_not @live.reload.destroy
    assert Build.exists?(@live.id)
  end

  test "removing the output still takes its build with it" do
    @target.make_permanent!

    assert_difference -> { Build.count }, -1 do
      @target.reload.destroy!
    end
  end

  test "the project can't be made private while a permanent output exists" do
    @target.make_permanent!

    assert_not @project.reload.update(visibility: :private)
    assert_includes @project.errors[:visibility].join, "permanent outputs"
    assert @target.reload.published?

    assert @project.reload.update(visibility: :unlisted)
  end

  test "a copy of the project does not inherit permanence" do
    @target.make_permanent!

    copy = @project.reload.full_dup
    copy.save!
    assert copy.targets.none?(&:permanent?)
  end
end
