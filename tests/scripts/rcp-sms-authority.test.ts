import { describe, expect, it } from 'vitest';
import { validateEmaSmsCrosswalk } from '../../scripts/rcp-sms-authority.ts';
import type {
  RcpCrosswalkEntry,
  RcpCrosswalkIdentityEvidence,
} from '../../scripts/rcp-evidence-model.ts';

const HEADER =
  '#SMS_ID,Substance_Name,Is_Preferred_Name,Language,Name_Source,Substance_Domain,Status,Substance_Type,Molecular_Formula,Molecular_Weight,Inchikey,Comment,Created_Date,Last_Updated_Date,EV_Code,SVG_Flag,UNII,INN_Number,PhEur_Number,EC_List/Number,Parent_Substance,Replacement_Substance';

function quote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function smsRow(
  id: string,
  name: string,
  preferred: 'True' | 'False',
  overrides: Partial<{
    language: string;
    domain: string;
    status: string;
    svg: string;
  }> = {},
): string {
  const fields = Array.from({ length: 22 }, () => '');
  fields[0] = id;
  fields[1] = name;
  fields[2] = preferred;
  fields[3] = overrides.language ?? 'English';
  fields[5] = overrides.domain ?? 'Human use';
  fields[6] = overrides.status ?? 'Current';
  fields[7] = 'Chemical';
  fields[14] = `EV-${id}`;
  fields[15] = overrides.svg ?? '1';
  return fields.map(quote).join(',');
}

function smsCsv(rows: readonly string[]): string {
  return `${HEADER}\n${rows.join('\n')}\n`;
}

function source(url: string, locator: string) {
  return {
    url,
    sha256: 'a'.repeat(64),
    retrievalTime: '2026-01-01T00:00:00.000Z',
    locator,
  };
}

function evidence(
  alias: string,
  id: string,
  method:
    | 'authority-exact-preferred-name'
    | 'authority-exact-public-alias'
    | 'official-bilingual-parallel-text'
    | 'official-product-composition',
  overrides: Partial<RcpCrosswalkIdentityEvidence> = {},
): RcpCrosswalkIdentityEvidence {
  return {
    alias,
    method,
    evidenceVersion: 'fictional-evidence-v1',
    authoritySystem: 'EMA-SMS',
    authorityIdentifier: id,
    reviewStatus: 'candidate-corroborated',
    sources: [
      source(
        'https://example.invalid/fictional-ro.pdf',
        'section 4.5 pages 6-7',
      ),
      source(
        'https://example.invalid/fictional-en.pdf',
        'section 4.5 pages 6-7',
      ),
    ],
    ...overrides,
  } as RcpCrosswalkIdentityEvidence;
}

function exactEntry(
  key: string,
  label: string,
  id: string,
  aliases: readonly string[],
  method:
    | 'authority-exact-public-alias'
    | 'official-bilingual-parallel-text' = 'official-bilingual-parallel-text',
  overrides: Partial<RcpCrosswalkEntry> = {},
): RcpCrosswalkEntry {
  return {
    key,
    label,
    aliases,
    identityStatus: 'exact-authority' as const,
    authoritySystem: 'EMA-SMS',
    authorityIdentifier: id,
    kind: 'single-ingredient' as const,
    identityEvidence: [
      evidence(label, id, 'authority-exact-preferred-name'),
      ...aliases.map((alias) => evidence(alias, id, method)),
    ],
    ...overrides,
  } as RcpCrosswalkEntry;
}

function fiveEntryCrosswalk() {
  const specs = [
    ['ingredient:fict-alpha', 'FICTALPHA', '100001', 'fictalfă'],
    ['ingredient:fict-beta', 'FICTBETA', '100002', 'fictbetă'],
    ['ingredient:fict-gamma', 'FICTGAMMA', '100003', 'fictgammaul'],
    ['ingredient:fict-delta', 'FICTDELTA', '100004', 'fictdeltina'],
    ['ingredient:fict-epsilon', 'FICTEPSILON', '100005', 'fictepsilonă'],
  ] as const;
  return {
    version: 'fictional-crosswalk-v1',
    entries: specs.map(([key, label, id, alias]) =>
      exactEntry(key, label, id, [alias]),
    ),
  };
}

function fiveEntryCsv() {
  return smsCsv([
    smsRow('100001', 'FICTALPHA', 'True'),
    smsRow('100002', 'FICTBETA', 'True'),
    smsRow('100003', 'FICTGAMMA', 'True'),
    smsRow('100004', 'FICTDELTA', 'True'),
    smsRow('100005', 'FICTEPSILON', 'True'),
  ]);
}

describe('EMA SMS crosswalk authority validation', () => {
  it('accepts five fictional bilingual alias candidates only with versioned provenance', () => {
    const result = validateEmaSmsCrosswalk(
      fiveEntryCrosswalk(),
      fiveEntryCsv(),
    );
    expect(result.status).toBe('validated');
    expect(result.validatedExactAuthorityEntries).toBe(5);
    expect(result.validatedIdentityEvidence).toBe(10);
  });

  it('fails closed when bilingual alias evidence is missing provenance or review corroboration', () => {
    const crosswalk = fiveEntryCrosswalk();
    const first = crosswalk.entries[0];
    if (!first) throw new Error('fixture missing first entry');
    const withoutSources = {
      ...crosswalk,
      entries: crosswalk.entries.map((entry, index) =>
        index === 0
          ? {
              ...entry,
              identityEvidence: (entry.identityEvidence ?? []).map(
                (item, itemIndex) =>
                  itemIndex === 1 ? { ...item, sources: [] } : item,
              ),
            }
          : entry,
      ),
    };
    expect(() =>
      validateEmaSmsCrosswalk(withoutSources, fiveEntryCsv()),
    ).toThrow(/provenance|source/i);
    expect((first.identityEvidence ?? [])[1]?.reviewStatus).toBe(
      'candidate-corroborated',
    );
  });

  it('rejects unreviewed identity evidence even when the SMS identifier itself is valid', () => {
    const crosswalk = fiveEntryCrosswalk();
    const unreviewed = {
      ...crosswalk,
      entries: crosswalk.entries.map((entry, index) =>
        index === 0
          ? {
              ...entry,
              identityEvidence: (entry.identityEvidence ?? []).map(
                (item, itemIndex) =>
                  itemIndex === 1
                    ? { ...item, reviewStatus: 'unreviewed' as never }
                    : item,
              ),
            }
          : entry,
      ),
    };
    expect(() => validateEmaSmsCrosswalk(unreviewed, fiveEntryCsv())).toThrow(
      /unreviewed/i,
    );
  });

  it('rejects identity evidence for an undeclared exact term', () => {
    const entry = exactEntry(
      'ingredient:fict-extra',
      'FICTEXTRA',
      '100042',
      [],
    );
    const crosswalk = {
      version: 'fictional-crosswalk-v1',
      entries: [
        {
          ...entry,
          identityEvidence: [
            ...(entry.identityEvidence ?? []),
            evidence(
              'undeclared fictional alias',
              '100042',
              'official-bilingual-parallel-text',
            ),
          ],
        },
      ],
    };
    const csv = smsCsv([smsRow('100042', 'FICTEXTRA', 'True')]);
    expect(() => validateEmaSmsCrosswalk(crosswalk, csv)).toThrow(
      /undeclared/i,
    );
  });

  it('rejects conflicting exact-authority evidence that maps one term to different identities', () => {
    const first = exactEntry('ingredient:fict-one', 'FICTONE', '100040', [
      'fictconflict',
    ]);
    const second = exactEntry('ingredient:fict-two', 'FICTTWO', '100041', [
      'fictconflict',
    ]);
    const csv = smsCsv([
      smsRow('100040', 'FICTONE', 'True'),
      smsRow('100041', 'FICTTWO', 'True'),
    ]);
    expect(() =>
      validateEmaSmsCrosswalk(
        { version: 'fictional-crosswalk-v1', entries: [first, second] },
        csv,
      ),
    ).toThrow(/ambiguous|conflict/i);
  });

  it('rejects an exact public alias that resolves to multiple valid human SMS identities', () => {
    const csv = smsCsv([
      smsRow('100010', 'FICTAMBIGUOUS-A', 'True'),
      smsRow('100010', 'FICTIPINA', 'False', { language: 'Spanish' }),
      smsRow('100011', 'FICTAMBIGUOUS-B', 'True'),
      smsRow('100011', 'FICTIPINA', 'False', { language: 'Portuguese' }),
    ]);
    const crosswalk = {
      version: 'fictional-crosswalk-v1',
      entries: [
        exactEntry(
          'ingredient:fict-ambiguous',
          'FICTAMBIGUOUS-A',
          '100010',
          ['FICTIPINA'],
          'authority-exact-public-alias',
        ),
      ],
    };
    expect(() => validateEmaSmsCrosswalk(crosswalk, csv)).toThrow(/ambiguous/i);
  });

  it('rejects non-current, non-human, or invalid-flag SMS identities', () => {
    const rows = [
      smsRow('100020', 'FICTNONCURRENT', 'True', { status: 'Non-current' }),
    ];
    const crosswalk = {
      version: 'fictional-crosswalk-v1',
      entries: [
        exactEntry(
          'ingredient:fict-noncurrent',
          'FICTNONCURRENT',
          '100020',
          [],
        ),
      ],
    };
    expect(() => validateEmaSmsCrosswalk(crosswalk, smsCsv(rows))).toThrow(
      /current valid human/i,
    );
  });

  it('preserves distinct active-moiety and salt-form identifiers and rejects collapsing them', () => {
    const entry = exactEntry(
      'ingredient:fict-moiety',
      'FICTMOIETY',
      '100030',
      [],
      'official-bilingual-parallel-text',
      {
        relatedAuthorityIdentities: [
          {
            role: 'salt-form',
            authoritySystem: 'EMA-SMS',
            authorityIdentifier: '100031',
          },
        ],
      },
    );
    const crosswalk = { version: 'fictional-crosswalk-v1', entries: [entry] };
    const csv = smsCsv([
      smsRow('100030', 'FICTMOIETY', 'True'),
      smsRow('100031', 'FICTMOIETY SULFATE', 'True'),
    ]);
    const result = validateEmaSmsCrosswalk(crosswalk, csv);
    expect(result.validatedRelatedAuthorityIdentities).toBe(1);
    const collapsed = {
      ...crosswalk,
      entries: [
        {
          ...entry,
          relatedAuthorityIdentities: [
            {
              role: 'salt-form' as const,
              authoritySystem: 'EMA-SMS',
              authorityIdentifier: '100030',
            },
          ],
        },
      ],
    };
    expect(() => validateEmaSmsCrosswalk(collapsed, csv)).toThrow(/salt/i);
  });
});
