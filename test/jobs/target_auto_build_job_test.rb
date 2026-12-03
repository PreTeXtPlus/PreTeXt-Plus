require "test_helper"

class TargetAutoBuildJobTest < ActiveJob::TestCase
  setup do
    @project = projects(:team)
    assert @project.user.has_subscriber_benefits?
    @target = @project.targets.create!(name: "Auto", kind: "website", auto_build: true)
    @project.update_column(:source_updated_at, 20.minutes.ago)
  end

  test "builds an auto-build target edited since its last build and idle since" do
    @target.builds.create!(status: :success, created_at: 1.hour.ago)

    assert_difference -> { @target.builds.count }, 1 do
      TargetAutoBuildJob.perform_now
    end
    assert @target.reload.latest_build.pending?
    assert_enqueued_with job: FullBuildJob
  end

  test "gives a never-built auto-build target its first build" do
    assert_difference -> { @target.builds.count }, 1 do
      TargetAutoBuildJob.perform_now
    end
  end

  test "waits while the project was edited within the idle window" do
    @project.update_column(:source_updated_at, 5.minutes.ago)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "skips targets already built since the last edit" do
    @target.builds.create!(status: :success, created_at: 15.minutes.ago)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "does not retry a failed build until the source changes again" do
    @target.builds.create!(status: :failed, created_at: 15.minutes.ago)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "leaves a target with a build still in flight alone" do
    @target.builds.create!(status: :sent_to_server, created_at: 1.hour.ago)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "skips targets without auto-build" do
    @target.update!(auto_build: false)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "skips targets whose owner no longer subscribes" do
    target = targets(:one_print)
    target.update_column(:auto_build, true)
    target.project.update_column(:source_updated_at, 20.minutes.ago)
    @target.update_column(:auto_build, false)

    assert_no_difference -> { Build.count } do
      TargetAutoBuildJob.perform_now
    end
  end

  test "queues rather than starts when the owner has no free build slot" do
    Build.stub(:slot_available?, false) do
      TargetAutoBuildJob.perform_now
    end

    assert @target.reload.latest_build.queued?
    assert_no_enqueued_jobs only: FullBuildJob
  end
end
