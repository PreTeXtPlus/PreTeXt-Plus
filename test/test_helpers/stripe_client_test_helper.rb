# Pay (13+) talks to Stripe through a Stripe::StripeClient from Pay::Stripe.client
# (e.g. `client.v1.subscriptions.list(...)`), not the legacy class methods like
# Stripe::Subscription.list, so stubbing those no longer intercepts Pay's requests.
#
# stub_stripe_client replaces Pay::Stripe.client for the block with a fake whose
# `v1` resources answer from a hash keyed by the call path after `v1`:
#
#   stub_stripe_client(
#     "subscriptions.list" => stripe_list([]),
#     "billing_portal.sessions.create" => portal,
#     "checkout.sessions.create" => ->(params, *) { sent = params; session }
#   ) { get subscriptions_path }
#
# A value that responds to #call is called with the request's arguments; anything
# else is returned as is. A call with no entry raises, so tests never reach Stripe.
module StripeClientTestHelper
  def stub_stripe_client(responses, &block)
    Pay::Stripe.stub(:client, ->(**) { FakeStripeClient.new(responses) }, &block)
  end

  # An empty (or given) Stripe list, which supports #auto_paging_each offline.
  def stripe_list(data = [])
    Stripe::ListObject.construct_from(object: "list", data: data, has_more: false)
  end

  class FakeStripeClient
    def initialize(responses, path = [])
      @responses = responses.transform_keys(&:to_s)
      @path = path
    end

    def v1
      self
    end

    def method_missing(name, *args, **kwargs)
      key = (@path + [ name ]).join(".")
      if @responses.key?(key)
        response = @responses[key]
        return response unless response.respond_to?(:call)
        kwargs.empty? ? response.call(*args) : response.call(*args, **kwargs)
      elsif @responses.keys.any? { |k| k.start_with?("#{key}.") }
        FakeStripeClient.new(@responses, @path + [ name ])
      else
        raise "Unstubbed Stripe client call: v1.#{key}"
      end
    end

    def respond_to_missing?(*)
      true
    end
  end
end
