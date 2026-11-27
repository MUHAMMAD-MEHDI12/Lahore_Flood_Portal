import Chart from '../components/Chart';
import {
  Card,
  DemoBanner,
  ErrorBox,
  Loading,
  NotAvailable,
  PageHeader,
  SourceNote,
  StatCard,
  Table,
} from '../components/ui';
import { useJson } from '../lib/data';
import { km2, nf } from '../lib/format';
import type { DepthArea, ImpactTable, Runoff } from '../lib/schemas';

export default function Impact() {
  const imp = useJson<ImpactTable>('data/demo/impact.json');
  const da = useJson<DepthArea>('data/real/depth_area.json');
  const ro = useJson<Runoff>('data/real/runoff.json');

  if (imp.loading || da.loading || ro.loading) return <Loading what="impact data" />;
  if (imp.error) return <ErrorBox message={imp.error} />;
  if (!imp.data || !da.data || !ro.data) return <ErrorBox message="Impact data is empty." />;

  const lc = ro.data.land_cover.classes;

  return (
    <>
      <PageHeader
        title="Impact"
        intro="Exposed population, buildings, roads, cropland, schools and health facilities inside the flood extent. None of these figures exist yet, because the exposure datasets have not been obtained — so this page reports that honestly rather than printing a zero."
      />

      <DemoBanner>
        No exposure or impact analysis has been run. Every impact figure below reads “Data not
        available” on purpose: showing a zero would suggest nobody is affected, which is not what the
        data says — it is what the absence of data says.
      </DemoBanner>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {imp.data.categories.map((c) => (
          <StatCard key={c.key} label={c.label} value={c.value} unit={c.unit} status="demo" />
        ))}
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Impact by depth class">
          <Table
            columns={['Depth class', 'Population', 'Buildings', 'Roads (km)']}
            numeric={[1, 2, 3]}
            rows={imp.data.by_depth_class.map((r) => [
              r.depth_class,
              r.population,
              r.buildings,
              r.roads_km,
            ])}
          />
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            The flooded areas themselves are known (they come from the model). What is missing is
            what sits inside them.
          </p>
        </Card>

        <Card title="What IS known — flooded area by depth" status="verified-model">
          <Table
            columns={['Depth greater than', 'Area']}
            numeric={[1]}
            rows={da.data.thresholds
              .filter((t) => t.ft <= 3)
              .map((t) => [`${t.ft} ft`, km2(t.area_km2)])}
          />
          <SourceNote source={da.data.source} date={da.data.data_date} status="verified-model" />
        </Card>
      </div>

      <Card title="Land cover inside the model area" status="verified" className="mt-5">
        <div className="grid gap-5 lg:grid-cols-2">
          <Chart
            height={280}
            ariaLabel="Bar chart of land cover inside the Lahore model area: cropland 57 percent, built-up 21.8 percent, grassland 8 percent, tree cover 8 percent"
            option={{
              grid: { left: 90, right: 40, top: 10, bottom: 30 },
              tooltip: { trigger: 'item' },
              xAxis: { type: 'value', name: '% of area', nameTextStyle: { fontSize: 11 } },
              yAxis: {
                type: 'category',
                data: [...lc].sort((a, b) => a.pct - b.pct).map((c) => c.name),
              },
              series: [
                {
                  type: 'bar',
                  data: [...lc].sort((a, b) => a.pct - b.pct).map((c) => c.pct),
                  itemStyle: { color: '#2563eb', borderRadius: [0, 3, 3, 0] },
                  barMaxWidth: 18,
                  label: { show: true, position: 'right', fontSize: 10, formatter: '{c}%' },
                },
              ],
            }}
          />
          <div>
            <Table
              columns={['Class', '% of area', 'Area (km²)', "Manning's n"]}
              numeric={[1, 2, 3]}
              rows={[...lc]
                .sort((a, b) => b.pct - a.pct)
                .map((c) => [c.name, nf(c.pct, 1), nf(c.area_km2), nf(c.manning_n, 3)])}
            />
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              {ro.data.land_cover.note}
            </p>
          </div>
        </div>
        <SourceNote
          source={ro.data.land_cover.source}
          date={ro.data.data_date}
          status="verified"
          extra={`Area-weighted Manning's n is ${ro.data.land_cover.area_weighted_manning_n}, but the model currently uses a uniform 0.06. Applying the varied value is an outstanding task.`}
        />
      </Card>

      <Card title="Datasets needed to complete this page" className="mt-5">
        <Table
          columns={['Impact category', 'Dataset', 'Holder or source', 'Licence']}
          rows={[
            ['Exposed population', 'WorldPop 100 m constrained, or census block data', 'WorldPop / Pakistan Bureau of Statistics', 'CC-BY 4.0 / restricted'],
            ['Buildings', 'Microsoft Global ML Building Footprints, or OSM buildings', 'Microsoft / OpenStreetMap', 'ODbL'],
            ['Roads', 'OSM road network for Lahore', 'OpenStreetMap', 'ODbL'],
            ['Cropland', 'Already available — ESA WorldCover class 40', 'ESA', 'CC-BY 4.0'],
            ['Schools', 'Punjab school census (School Education Department)', 'Government of Punjab', 'Request needed'],
            ['Health facilities', 'Punjab health facility register', 'Government of Punjab', 'Request needed'],
          ]}
        />
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Once a dataset arrives, drop it into <code>public/data/</code>, register it in{' '}
          <code>layers.json</code>, and replace <code>data/demo/impact.json</code> with the computed
          figures. Join it to the flood extent with a zonal count inside each depth class.
        </p>
      </Card>

      <div className="mt-5">
        <NotAvailable
          what="Impact by administrative unit cannot be produced."
          why="The supplied Lahore boundary is a single polygon with no subdivisions, so there is nothing to aggregate into. Add a real tehsil or union-council layer with stable area_id values and this breakdown becomes possible."
        />
      </div>
    </>
  );
}
