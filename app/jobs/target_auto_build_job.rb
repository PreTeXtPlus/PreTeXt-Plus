# frozen_string_literal: true

# Rebuilds the targets authors have marked auto-build (a subscriber feature) once
# their project has changed since the last attempt and then sat idle for
# Target::AUTO_BUILD_IDLE. See Target#auto_build_due? for exactly what qualifies.
#
# Builds count against the project owner's concurrent-build slots, so past that limit
# they queue like any other build rather than failing.
class TargetAutoBuildJob < ApplicationJob
  queue_as :default

  def perform
    Target.unscope(:order).where(auto_build: true)
          .joins(:project).where(projects: { source_updated_at: ..Target::AUTO_BUILD_IDLE.ago })
          .includes(:latest_build, project: :user).find_each do |target|
      next unless target.auto_build_due?

      build = target.new_build_for(target.project.user)
      build.save!
      build.start! if build.pending?
      # A queued build never passes through Build#mark!, which is what normally pushes
      # the row; push it here so an open dashboard shows the build waiting.
      target.reload.broadcast_row
    rescue StandardError => e
      # One target that will not build must not stop the rest.
      Honeybadger.notify(e, context: { target_id: target.id })
      Rails.logger.error("[auto-build] could not start a build of target #{target.id}: #{e.message}")
    end
  end
end
