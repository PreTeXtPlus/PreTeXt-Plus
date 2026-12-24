class AddAutoBuildToTargets < ActiveRecord::Migration[8.1]
  def change
    add_column :targets, :auto_build, :boolean, default: false, null: false
  end
end
