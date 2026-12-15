# When an author froze this output: set once, never cleared. Doubles as the flag
# (Target#permanent?) and as the date the published badge states.
class AddPermanentAtToTargets < ActiveRecord::Migration[8.1]
  def change
    add_column :targets, :permanent_at, :datetime
  end
end
