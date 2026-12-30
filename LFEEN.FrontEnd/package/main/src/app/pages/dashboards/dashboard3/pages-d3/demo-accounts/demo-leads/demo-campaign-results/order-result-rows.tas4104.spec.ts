import { DemoCampaignResultRow } from '../../../../interfaces/demo-lead.model';
import { orderResultRows } from './demo-campaign-results.component';

const row = (campaignId: string | null, utmContent: string | null): DemoCampaignResultRow => ({
  campaign: campaignId ? { id: campaignId, name: campaignId } : null,
  utmContent,
  leads: 1,
});

describe('orderResultRows (TAS-4104)', () => {
  it('puts each campaign before its ads, and «without campaign» last', () => {
    const lines = orderResultRows([
      row(null, null),
      row('b', 'video1'),
      row('a', null),
      row('a', 'story1'),
      row('b', null),
    ]);
    expect(lines.map(l => `${l.kind}:${l.row.campaign?.id ?? '-'}:${l.row.utmContent ?? '-'}`)).toEqual([
      'campaign:a:-',
      'ad:a:story1',
      'campaign:b:-',
      'ad:b:video1',
      'none:-:-',
    ]);
  });

  it('keeps ads whose campaign row is missing', () => {
    const lines = orderResultRows([row('x', 'video1')]);
    expect(lines.length).toBe(1);
    expect(lines[0].kind).toBe('ad');
  });

  it('empty in, empty out', () => {
    expect(orderResultRows([])).toEqual([]);
  });
});
