class TargetsController < ApplicationController
  load_and_authorize_resource :project
  load_and_authorize_resource :target, through: :project

  # The drawer: build history, the last log, and settings. A drawer rather than a page
  # because build history is a rabbit hole you want to back out of with Escape.
  #
  # An overlay needs something behind it, and plenty of things arrive here as a full-page
  # visit rather than through the dashboard's frame: the breadcrumb on a build log, the
  # redirect after checking or deleting a build, a bookmarked URL. Rendering the drawer
  # alone left those on a page whose entire body was the panel -- so closing it emptied
  # the document and only a reload brought anything back. Answering with the dashboard,
  # drawer already open, means close always lands on the project.
  def show
    return if turbo_frame_request_id == "drawer"

    # Rendering projects/show here means it needs what ProjectsController#show gives
    # that template -- see the comment there on why this is preloaded rather than left
    # to N+1 per row.
    @targets = @project.targets.includes(:current_build, :latest_build).to_a
    render "projects/show"
  end

  def create
    if @target.save
      redirect_to project_path(@project), notice: "Added the #{@target.name} output."
    else
      redirect_to project_path(@project), alert: @target.errors.full_messages.to_sentence
    end
  end

  def update
    if @target.update(target_params)
      return render_auto_build_toggle if @target.saved_change_to_auto_build?

      redirect_to project_path(@project), notice: @target.saved_change_to_name? ? "Output renamed." : "Saved."
    else
      redirect_to project_target_path(@project, @target), alert: @target.errors.full_messages.to_sentence
    end
  end

  # Publishing never triggers a build: it exposes the build the target already points
  # at, and is reversible immediately.
  def publish
    publishing = params[:published].to_s != "false"

    if !publishing && @target.permanent?
      return redirect_to project_path(@project),
                         alert: "#{@target.name} is permanent and can't be unpublished."
    end

    if publishing && @target.current_build.nil?
      return redirect_to project_path(@project),
                         alert: "Build #{@target.name} before publishing it."
    end

    was_private = @project.private_visibility?
    @target.update!(published: publishing)

    # Publishing on a private project escalates it to Unlisted (see
    # Target#unlist_project_if_needed) -- a page-wide change (the visibility pill in the
    # heading, the profile listing), not just this row's, so it gets a full reload instead
    # of the row/drawer-only turbo_stream update below.
    if was_private && !@project.reload.private_visibility?
      return redirect_to project_path(@project),
                         notice: "#{@target.name} is now published. This project's visibility is now Unlisted."
    end

    respond_to do |format|
      format.turbo_stream do
        streams = [ turbo_stream.replace(
          ActionView::RecordIdentifier.dom_id(@target),
          partial: "targets/target", locals: { target: @target }
        ) ]

        # Publishing from the drawer has to redraw the drawer as well: it is the surface
        # that shows the public URL, and it would otherwise keep offering "Publish" for
        # something already published.
        #
        # Guarded on the frame id rather than done unconditionally, because the dashboard
        # carries an empty "drawer" frame of its own -- an unguarded update would pop the
        # drawer open on anyone who published from a row.
        #
        # update rather than replace, so that the frame element -- and the src a build's
        # broadcast reloads -- survives; see the same call in builds#create.
        if turbo_frame_request_id == "drawer"
          streams << turbo_stream.update("drawer",
            partial: "targets/drawer", locals: { project: @project, target: @target })
        end

        render turbo_stream: streams
      end
      format.html do
        redirect_to project_path(@project),
                    notice: publishing ? "#{@target.name} is now public." : "#{@target.name} is no longer public."
      end
    end
  end

  # Rolls what readers see back one step, by destroying the newest successful build:
  # Build's after_destroy re-runs sync_from_builds!, which promotes the previous success
  # to current_build. Not a new mechanism -- deleting a build has always fallen back this
  # way -- just a button over the one step the retention window guarantees is there.
  # Exactly one step deep, deliberately: deeper history is precisely what prune_builds!
  # no longer keeps, and an author who wants an older state rebuilds from source.
  def revert
    if @target.permanent?
      return redirect_to project_target_path(@project, @target),
                         alert: "#{@target.name} is permanent, so its build can't be replaced."
    end

    previous = @target.previous_successful_build
    if previous.nil?
      return redirect_to project_target_path(@project, @target),
                         alert: "There is no earlier build to go back to."
    end

    @target.current_build.destroy!
    redirect_to project_target_path(@project, @target),
                notice: "Restored the build from #{previous.created_at.to_fs(:long)}.",
                status: :see_other
  end

  # Freezes a published output on the build it serves: see Target#make_permanent!.
  # Irreversible, which is why it is offered only in the drawer, behind a confirm.
  #
  # Offered on the row and in the drawer; each lands back where it was clicked. A full
  # page either way, never a row-only stream: the visibility picker in the heading
  # changes too (Private is no longer allowed).
  def make_permanent
    back = params[:from] == "drawer" ? project_target_path(@project, @target) : project_path(@project)

    unless @target.permanent_eligible?
      return redirect_to back, status: :see_other,
                         alert: "Only a published output with a finished, live build can be made permanent."
    end

    @target.make_permanent!
    redirect_to back, status: :see_other,
                notice: "#{@target.name} is now permanent. Its public link will keep serving this build."
  end

  def destroy
    @target.destroy!
    redirect_to project_path(@project),
                notice: "Removed the #{@target.name} output.", status: :see_other
  end

  private

    def target_params
      params.expect(target: [ :name, :kind, :auto_build ])
    end

    # The auto-build switch sits on the dashboard row and in the drawer, so flipping it
    # redraws those in place rather than reloading the page. Same shape, and the same
    # frame-id guard, as publish above.
    def render_auto_build_toggle
      notice = @target.auto_build? ? "Auto-build is on for #{@target.name}." :
                                     "Auto-build is off for #{@target.name}."
      respond_to do |format|
        format.turbo_stream do
          streams = [ turbo_stream.replace(
            ActionView::RecordIdentifier.dom_id(@target),
            partial: "targets/target", locals: { target: @target }
          ) ]
          if turbo_frame_request_id == "drawer"
            streams << turbo_stream.update("drawer",
              partial: "targets/drawer", locals: { project: @project, target: @target })
          end
          render turbo_stream: streams
        end
        format.html { redirect_to project_path(@project), notice: notice }
      end
    end
end
