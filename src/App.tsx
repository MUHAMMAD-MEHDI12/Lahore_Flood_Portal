import { Navigate, Route, Routes } from 'react-router-dom';
import StormView from './storm/StormView';

/**
 * One dashboard. The older atlas pages were folded into it (scenarios, compare,
 * your own rain test, street photos, where water collects) or removed.
 */
export default function App() {
  return (
    <Routes>
      <Route index element={<StormView />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
