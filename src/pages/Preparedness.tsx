import { useState } from 'react';
import { Card, PageHeader, Table } from '../components/ui';

type Phase = 'before' | 'during' | 'after';

const GUIDANCE: Record<Phase, { heading: string; items: string[] }[]> = {
  before: [
    {
      heading: 'Know your own risk',
      items: [
        'Find out whether your street has flooded before, and how deep. Neighbours who have lived there longest are the best source.',
        'Note where the nearest higher ground is, and more than one route to reach it.',
        'Check whether your home sits below road level — underpasses, basements and low plots fill first.',
      ],
    },
    {
      heading: 'Prepare the house',
      items: [
        'Clear the drain outside your gate and the roof outlets before the monsoon starts.',
        'Move electrical sockets, inverters and batteries above the level water has reached before.',
        'Keep important documents in a sealed bag, and photograph them so a copy exists elsewhere.',
        'Keep sandbags or plastic sheeting ready if water has entered the house before.',
      ],
    },
    {
      heading: 'Prepare an emergency bag',
      items: [
        'Drinking water, dry food, a torch with spare batteries, a power bank.',
        'Essential medicines with their prescriptions, and anything a baby or elderly relative needs daily.',
        'Cash in small notes — card machines and ATMs fail when power is out.',
        'A battery or wind-up radio, because mobile networks often fail before radio does.',
      ],
    },
    {
      heading: 'Agree a plan with your family',
      items: [
        'Decide where you will go and who will collect whom, before you need to.',
        'Agree one out-of-area contact everyone calls, so you can confirm each other are safe.',
        'Write the plan down. People forget details under stress.',
      ],
    },
  ],
  during: [
    {
      heading: 'Do not enter floodwater',
      items: [
        'Do not walk or drive through moving water. Shallow-looking water hides open manholes, washed-out road and live cables.',
        'Floodwater in a city carries sewage. Any cut that touches it needs cleaning and medical attention.',
        'Turn back and find another route. Most flood deaths involve people entering water they believed was shallow.',
      ],
    },
    {
      heading: 'Electricity',
      items: [
        'Switch off the mains at the board before water reaches sockets — but never touch the board if it is already wet or you are standing in water.',
        'Report fallen or sparking cables; keep everyone well clear.',
        'Do not run a generator indoors, in a garage, or near a window.',
      ],
    },
    {
      heading: 'If you must move',
      items: [
        'Go up, not out, if water is rising fast and you cannot leave safely.',
        'Take the emergency bag and medicines, nothing else.',
        'Tell someone outside the area where you are going.',
      ],
    },
    {
      heading: 'Information',
      items: [
        'Follow instructions from the official rescue and disaster management services. They have information this portal does not.',
        'Treat forwarded messages with caution — flood rumours spread faster than facts.',
      ],
    },
  ],
  after: [
    {
      heading: 'Before going back in',
      items: [
        'Wait until the authorities say the area is safe.',
        'Have the electrical system checked by an electrician before switching it back on.',
        'Look for structural damage — cracked walls, a sagging roof, undermined foundations.',
      ],
    },
    {
      heading: 'Health',
      items: [
        'Assume floodwater was contaminated. Clean and disinfect every surface it touched.',
        'Boil or treat drinking water until the supply is confirmed safe.',
        'Standing water breeds mosquitoes within days — empty every container, tyre and cooler.',
        'Throw away food and medicine that touched floodwater, including sealed items whose seal may have failed.',
      ],
    },
    {
      heading: 'Records',
      items: [
        'Photograph the damage and the water line before cleaning up.',
        'Keep receipts for emergency repairs.',
        'Write down how deep the water reached and how long it stayed — this is exactly the information flood models lack.',
      ],
    },
  ],
};

export default function Preparedness() {
  const [phase, setPhase] = useState<Phase>('before');

  return (
    <>
      <PageHeader
        title="Preparedness"
        intro="General guidance for before, during and after a flood. This is standard public-safety advice, not instructions issued by any authority — in an actual event, follow the official rescue and disaster management services."
      />

      <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        <p className="font-semibold">This is general advice, not an official instruction</p>
        <p className="mt-0.5 leading-relaxed">
          This portal is an independent student research project. It does not issue warnings,
          evacuation orders or all-clear notices, and the guidance below is generic rather than
          tailored to any particular street or event. Where this page and an official instruction
          disagree, follow the official instruction.
        </p>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {(
          [
            ['before', 'Before a flood'],
            ['during', 'During a flood'],
            ['after', 'After a flood'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setPhase(k)}
            className={`btn ${phase === k ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {GUIDANCE[phase].map((block) => (
          <Card key={block.heading} title={block.heading}>
            <ul className="ml-5 list-disc space-y-1.5 text-sm leading-relaxed text-slate-700">
              {block.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <Card title="Lahore-specific points from this project's own analysis" status="verified" className="mt-5">
        <Table
          columns={['Finding', 'What it means for you']}
          rows={[
            [
              'Lahore has only about 25 m of relief across the whole district',
              'Water does not drain away downhill quickly. It spreads and sits, so even modest rainfall produces very widespread shallow flooding.',
            ],
            [
              'The soil is loam, Hydrologic Soil Group C — slow infiltration',
              'The ground absorbs water slowly. After a wet spell it absorbs very little, and the same rainfall then produces roughly twice the runoff.',
            ],
            [
              'About 22% of the model area is built-up, and runoff there is roughly 38% of rainfall against 22% on cropland',
              'Paved areas shed most of what falls on them. The water has to go somewhere, and it goes to the lowest nearby point.',
            ],
            [
              'Modelled depth above 3 ft covers only about 15 km², while depth above 0.5 ft covers about 292 km²',
              'The common danger in Lahore is wide, shallow water across many neighbourhoods, not a wall of water. Shallow water still stops traffic, shorts electrics and carries sewage.',
            ],
            [
              'Underpasses and low plots were deliberately left in the terrain rather than filled',
              'These are the places that fill first and deepest. Treat any underpass as impassable during heavy rain.',
            ],
          ]}
        />
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          These points come from this project's own terrain, soil and model analysis. The depth
          figures are an upper bound, because the model does not yet include infiltration or drainage.
        </p>
      </Card>
    </>
  );
}
