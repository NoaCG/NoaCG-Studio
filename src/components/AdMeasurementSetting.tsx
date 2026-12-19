import { useState } from 'react';
import { getAccessToken } from '../backend/auth';
import { useAuthState } from './auth/useAuthState';
import { hostedAdMeasurement, withdrawAdMeasurement } from '../backend/adMeasurement';

export default function AdMeasurementSetting() {
  const [status, setStatus] = useState('');
  const { status: authStatus } = useAuthState();
  if (!hostedAdMeasurement()) return null;
  return (
    <div className="dlg-row">
      <div>
        <strong>Ad measurement</strong>
        <p className="dlg-hint">Withdraw your optional ad measurement consent and request removal of associated NoaCG records.</p>
        {status && <p className="dlg-hint" role="status">{status}</p>}
      </div>
      <button type="button" onClick={async () => {
        setStatus('Updating…');
        const token = await getAccessToken().catch(() => null);
        if (authStatus === 'signed-in' && !token) {
          setStatus('Could not confirm your account. Try withdrawing again after signing in.');
          return;
        }
        const removed = await withdrawAdMeasurement(token);
        setStatus(removed ? 'Ad measurement withdrawn.' : 'Measurement stopped on this browser. Try withdrawing again to confirm account removal.');
      }}>Withdraw consent</button>
    </div>
  );
}
