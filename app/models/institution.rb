# Institutions with paying PreTeXt.Plus subscribers, shown in the home page
# logo carousel. A curated, static list kept in config/institutions.yml; an
# entry whose logo file is missing is skipped rather than breaking the page.
class Institution
  SOURCE = Rails.root.join("config/institutions.yml")
  LOGO_DIR = Rails.root.join("app/assets/images/institutions")

  Entry = Struct.new(:domain, :name, :url, :logo, :logo_dark, keyword_init: true) do
    def logo_path = "institutions/#{logo}"
    def logo_dark_path = logo_dark && "institutions/#{logo_dark}"
  end

  def self.entries
    @entries ||= YAML.load_file(SOURCE).map { |attrs| Entry.new(**attrs.symbolize_keys) }.freeze
  end

  def self.all
    entries.select { |e| e.logo.present? && LOGO_DIR.join(e.logo).file? }
  end
end
