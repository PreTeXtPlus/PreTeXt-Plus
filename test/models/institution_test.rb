require "test_helper"

class InstitutionTest < ActiveSupport::TestCase
  test "every registry entry has a domain, name, url and an existing logo" do
    assert_not_empty Institution.entries
    Institution.entries.each do |entry|
      assert entry.domain.present?, "missing domain: #{entry.inspect}"
      assert entry.name.present?, "missing name for #{entry.domain}"
      assert_match %r{\Ahttps://}, entry.url, "bad url for #{entry.domain}"
      assert Institution::LOGO_DIR.join(entry.logo).file?, "missing logo for #{entry.domain}: #{entry.logo}"
      if entry.logo_dark
        assert Institution::LOGO_DIR.join(entry.logo_dark).file?, "missing dark logo for #{entry.domain}"
      end
    end
  end

  test "domains are unique" do
    domains = Institution.entries.map(&:domain)
    assert_equal domains.uniq, domains
  end
end
