class TermsController < ApplicationController
  allow_unauthenticated_access

  def tos
    show_term(:tos, "Terms of Service")
  end

  def privacy
    show_term(:privacy, "Privacy Policy")
  end

  private

  # The policies only exist as HTML, so they're rendered as HTML whatever format
  # was asked for (e.g. /tos.txt, or a crawler sending "Accept: text/plain"),
  # rather than raising ActionView::MissingTemplate.
  def show_term(policy_type, title)
    @term = Term.current(policy_type)
    return redirect_to(:root) if @term.blank?

    @term_title = title
    render "show", formats: :html
  end
end
