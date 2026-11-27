import { useState } from 'react';
import MapView from '../components/MapView';
import {
  Card,
  DemoBanner,
  ErrorBox,
  Legend,
  Loading,
  NotAvailable,
  PageHeader,
  PageHeader as _PH,
  Table,
} from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import type { Helplines } from '../lib/schemas';

void _PH;

const GROUPS = [
  { id: 'relief_camps', label: 'Relief camps', colour: '#16a34a' },
  { id: 'hospitals', label: 'Hospitals', colour: '#dc2626' },
  { id: 'rescue_stations', label: 'Rescue stations', colour: '#ea580c' },
  { id: 'evacuation_points', label: 'Evacuation points', colour: '#0891b2' },
];

export default function Emergency() {
  const layers = useLayers();
  const help = useJson<Helplines>('data/demo/helplines.json');
  const [on, setOn] = useState<string[]>(GROUPS.map((g) => g.id));

  if (layers.loading || help.loading) return <Loading what="emergency response data" />;
  if (layers.error) return <ErrorBox message={layers.error} />;

  const mapLayers = (layers.data?.layers ?? []).filter(
    (l) => ['district', 'water', 'flood_depth_s1'].includes(l.id) || GROUPS.some((g) => g.id === l.id),
  );

  return (
    <>
      <PageHeader
        title="Emergency Response"
        intro="Relief camps, hospitals, rescue stations, evacuation points and helplines. Every location and number on this page is a deliberate placeholder — publishing unverified emergency information is worse than publishing none."
      />

      <div className="mb-5 rounded-lg border-2 border-rose-400 bg-rose-50 p-4">
        <p className="text-sm font-bold uppercase tracking-wide text-rose-900">
          Do not use this page in an emergency
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-rose-900">
          Nothing here is verified. The camp and evacuation-point positions are randomly generated,
          the contact numbers are the literal string “DEMO-000-0000”, and no route on this map has
          been checked for passability. In a real emergency, contact the official rescue and disaster
          management services directly.
        </p>
      </div>

      <DemoBanner>
        Facility locations were generated at random inside the district boundary so the layer
        switching and popups could be tested. They correspond to nothing on the ground.
      </DemoBanner>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Facilities map" status="demo" className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={on.includes(g.id)}
                onClick={() =>
                  setOn((v) => (v.includes(g.id) ? v.filter((x) => x !== g.id) : [...v, g.id]))
                }
                className={`btn !py-1 !text-xs ${on.includes(g.id) ? '!border-brand-700 !bg-brand-50 !text-brand-900' : '!text-slate-400'}`}
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: g.colour }}
                />
                {g.label}
              </button>
            ))}
          </div>
          <MapView
            layers={mapLayers}
            active={['district', 'water', 'flood_depth_s1', ...on]}
            opacity={{ flood_depth_s1: 0.45 }}
            basemap="light"
            height="30rem"
            fitTo="district"
            showCoordinates
          />
          <div className="mt-3">
            <Legend items={GROUPS.filter((g) => on.includes(g.id)).map((g) => ({ colour: g.colour, label: `${g.label} (DEMO)` }))} />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            The modelled flood depth is shown faintly underneath so you can see how a facility layer
            would be read against it. With real facility data, this is the view that answers “which
            hospitals sit in water deeper than one foot?”
          </p>
        </Card>

        <div className="space-y-5">
          <Card title="Helplines" status="demo">
            {help.data ? (
              <>
                <Table
                  columns={['Service', 'Number']}
                  rows={help.data.entries.map((e) => [
                    e.service,
                    <span key={e.service} className="font-mono text-rose-700">
                      {e.number}
                    </span>,
                  ])}
                />
                <p className="mt-2 text-xs leading-relaxed text-slate-500">{help.data.note}</p>
              </>
            ) : (
              <NotAvailable what="Helpline list could not be loaded." />
            )}
          </Card>

          <Card title="Evacuation routing">
            <NotAvailable
              what="No evacuation routes are published."
              why="A route can only be called safe if its passability has been verified during an actual event — by field report, traffic data or imagery. This project has none of that. Drawing a route from a road network alone would imply a safety claim the data cannot support, so no routing is offered at all."
            />
          </Card>
        </div>
      </div>

      <Card title="What real data this page needs" className="mt-5">
        <Table
          columns={['Layer', 'Holder', 'Why it must be verified']}
          rows={[
            ['Relief camps', 'PDMA Punjab / District Administration Lahore', 'A camp that is not there sends people to an empty field'],
            ['Hospitals and health facilities', 'Punjab health facility register', 'Capacity and whether the site itself floods both matter'],
            ['Rescue stations', 'Rescue 1122 Punjab', 'Station lists change; an old list wastes response time'],
            ['Evacuation points', 'District Administration Lahore', 'Must be above the flood level and reachable'],
            ['Helpline numbers', 'PDMA / Rescue 1122 / WASA', 'A wrong number in an emergency is actively harmful'],
            ['Road passability', 'Field reports or traffic data during an event', 'Cannot be inferred from a map'],
          ]}
        />
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Until each row is supplied by its holder and dated, this page stays in demo state. Replace
          the files under <code>public/data/demo/</code>, change each layer’s{' '}
          <code>status</code> to <code>verified</code> in <code>layers.json</code>, add a{' '}
          <code>data_date</code>, and run <code>npm run validate</code>.
        </p>
      </Card>
    </>
  );
}
