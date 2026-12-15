import { loadLooks } from '../../model/packets';
import { setDefaultBrand } from '../../model/brand';
import { setWorkingMode, WORKING_MODES, WORKING_MODE_LABELS, type WorkingMode } from '../../model/accountProfile';
import { useAccountProfile } from './useAccountProfile';

/**
 * Settings' "Brand & style defaults": the two account-profile fields a person sets once
 * (docs/work-specs/account-style-profile/spec.md AC-1). How their coding agent works with them,
 * and the brand new graphics start from. Both are kept in the account profile, so another browser
 * and the agent read the same answer. Favourites are starred on the library rows themselves.
 */
export default function ProfileSettings() {
  const { profile, defaultBrandId } = useAccountProfile();
  const looks = loadLooks();
  // A default that names a deleted look reads as none, as loadBrand resolves it.
  const brandValue = defaultBrandId && looks.some((l) => l.id === defaultBrandId) ? defaultBrandId : '';
  return (
    <div className="dlg-rows" data-testid="profile-settings">
      <div className="dlg-row">
        <label htmlFor="set-agent-mode">Agent mode</label>
        <select
          id="set-agent-mode"
          value={profile?.mode ?? 'just-do-it'}
          onChange={(event) => setWorkingMode(event.target.value as WorkingMode)}
          title="How your coding agent works with you when it makes graphics"
          data-testid="profile-mode"
        >
          {WORKING_MODES.map((mode) => (
            <option key={mode} value={mode}>{WORKING_MODE_LABELS[mode]}</option>
          ))}
        </select>
      </div>
      <div className="dlg-row">
        <label htmlFor="set-default-brand">Default brand</label>
        <select
          id="set-default-brand"
          value={brandValue}
          onChange={(event) => setDefaultBrand(event.target.value || null)}
          title="The brand new graphics and your agent start from"
          data-testid="profile-default-brand"
        >
          <option value="">None</option>
          {looks.map((look) => (
            <option key={look.id} value={look.id}>{look.name}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
