import { Link, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import MapExplorer from './pages/MapExplorer';
import RiverRainfall from './pages/RiverRainfall';
import FloodExtent from './pages/FloodExtent';
import Risk from './pages/Risk';
import Impact from './pages/Impact';
import UrbanFlooding from './pages/UrbanFlooding';
import Emergency from './pages/Emergency';
import Historical from './pages/Historical';
import Preparedness from './pages/Preparedness';
import Reports from './pages/Reports';
import Methodology from './pages/Methodology';
import ScenarioLab from './pages/ScenarioLab';
import StormView from './storm/StormView';

function NotFound() {
  return (
    <div className="card max-w-xl">
      <h1 className="text-lg font-semibold text-slate-900">Page not found</h1>
      <p className="mt-2 text-sm text-slate-600">
        That address does not match any section of this portal.
      </p>
      <Link to="/map" className="btn btn-primary mt-4">
        Back to the map
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route index element={<StormView />} />
      <Route element={<Layout />}>
        <Route path="map" element={<MapExplorer />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="scenarios" element={<ScenarioLab />} />
        <Route path="river-rainfall" element={<RiverRainfall />} />
        <Route path="flood-extent" element={<FloodExtent />} />
        <Route path="risk" element={<Risk />} />
        <Route path="impact" element={<Impact />} />
        <Route path="urban-flooding" element={<UrbanFlooding />} />
        <Route path="emergency" element={<Emergency />} />
        <Route path="historical" element={<Historical />} />
        <Route path="preparedness" element={<Preparedness />} />
        <Route path="reports" element={<Reports />} />
        <Route path="methodology" element={<Methodology />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
