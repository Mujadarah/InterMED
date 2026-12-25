import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  validatePidbV3LocalPathLexically,
  validatePidbV3PreflightFile,
  type PidbV3PreflightOptions,
} from '../../scripts/pidb-v3-preflight.ts';

function productionShapedXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<UDTRAEK navn="Fictional production-shaped professional extract" version="V3" iIncludeBorgerFelter="False">
  <NIVEAU2ER>
    <NIVEAU2><ID_Niveau2>FICT-L2-A</ID_Niveau2><Versionsdato>fictional-version-date-a</Versionsdato><ID_Interaktion>FICT-IA-A</ID_Interaktion><Litteraturgennemgang>Fictional review placeholder.</Litteraturgennemgang><Klasseeffekt>Fictional class placeholder.</Klasseeffekt></NIVEAU2>
    <NIVEAU2><ID_Niveau2>FICT-L2-B</ID_Niveau2><Versionsdato>fictional-version-date-b</Versionsdato><ID_Interaktion>FICT-IA-B</ID_Interaktion><Litteraturgennemgang>Fictional review placeholder.</Litteraturgennemgang><Klasseeffekt>Fictional class placeholder.</Klasseeffekt></NIVEAU2>
  </NIVEAU2ER>
  <STOFTYPER></STOFTYPER>
  <STOFFER>
    <STOF><ID_Stof>FICT-STOF-A</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictional substance A</Navn><Sortering>1</Sortering><Tekst_XML></Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
    <STOF><ID_Stof>FICT-STOF-B</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictional substance B</Navn><Sortering>2</Sortering><Tekst_XML></Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
    <STOF><ID_Stof>FICT-STOF-C</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictional substance C</Navn><Sortering>3</Sortering><Tekst_XML></Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
  </STOFFER>
  <STOFGRUPPER></STOFGRUPPER>
  <STOFGRUPPERINGER></STOFGRUPPERINGER>
  <SUBSTANSER></SUBSTANSER>
  <PRAEPARATGRUPPERINGER></PRAEPARATGRUPPERINGER>
  <PRAEPARATER></PRAEPARATER>
  <TEKSTER></TEKSTER>
  <REFERENCETYPER></REFERENCETYPER>
  <REFERENCER>
    <REFERENCE><ID_Reference>FICT-REF-1</ID_Reference><ID_Referencetype>FICT-REF-TYPE</ID_Referencetype><Ref_Manager_Nr>FICT-001</Ref_Manager_Nr><Forfatter_forkortelse>Fictional author placeholder</Forfatter_forkortelse><Abstract_Summary>Fictional abstract placeholder.</Abstract_Summary></REFERENCE>
    <REFERENCE><ID_Reference>FICT-REF-2</ID_Reference><ID_Referencetype>FICT-REF-TYPE</ID_Referencetype><Ref_Manager_Nr>FICT-002</Ref_Manager_Nr><Forfatter_forkortelse>Fictional author placeholder</Forfatter_forkortelse><Abstract_Summary></Abstract_Summary></REFERENCE>
  </REFERENCER>
  <INTERAKTIONER>
    <INTERAKTION><ID_Interaktion>FICT-IA-A</ID_Interaktion><Redigeringsdato>fictional-edit-date-a</Redigeringsdato><Litteraturdato>fictional-literature-date-a</Litteraturdato><Nr>1</Nr></INTERAKTION>
    <INTERAKTION><ID_Interaktion>FICT-IA-B</ID_Interaktion><Redigeringsdato>fictional-edit-date-b</Redigeringsdato><Litteraturdato>fictional-literature-date-b</Litteraturdato><Nr>2</Nr></INTERAKTION>
  </INTERAKTIONER>
  <INTERAKTION_STOFGRUPPER></INTERAKTION_STOFGRUPPER>
  <NIVEAU3ER>
    <NIVEAU3><ID_Niveau2>FICT-L2-A</ID_Niveau2><ID_Niveau3>FICT-L3-1</ID_Niveau3><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Fictional first pair text.</Tekst><Rekommandationstekst>Fictional first recommendation text.</Rekommandationstekst><ID_Stof1>FICT-STOF-B</ID_Stof1><ID_Stof2>FICT-STOF-A</ID_Stof2></NIVEAU3>
    <NIVEAU3><ID_Niveau2>FICT-L2-B</ID_Niveau2><ID_Niveau3>FICT-L3-2</ID_Niveau3><ID_Dokumentationsgrad>FICT-DOC-2</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-2</ID_Rekommandation><Tekst>Fictional second pair text.</Tekst><Rekommandationstekst>Fictional second recommendation text.</Rekommandationstekst><ID_Stof1>FICT-STOF-A</ID_Stof1><ID_Stof2>FICT-STOF-B</ID_Stof2></NIVEAU3>
    <NIVEAU3><ID_Niveau2>FICT-L2-A</ID_Niveau2><ID_Niveau3>FICT-L3-3</ID_Niveau3><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Fictional nonduplicate pair text.</Tekst><Rekommandationstekst></Rekommandationstekst><ID_Stof1>FICT-STOF-A</ID_Stof1><ID_Stof2>FICT-STOF-C</ID_Stof2></NIVEAU3>
  </NIVEAU3ER>
  <NIVEAU3_STOFFER></NIVEAU3_STOFFER>
  <REFERENCETILKNYTNINGER>
    <REFERENCETILKNYTNING><ID_Referencetilknytning>FICT-REFLINK-1</ID_Referencetilknytning><ID_Interaktion>FICT-IA-A</ID_Interaktion><ID_Reference>FICT-REF-1</ID_Reference></REFERENCETILKNYTNING>
  </REFERENCETILKNYTNINGER>
  <REFERENCESTOFFER></REFERENCESTOFFER>
  <KLINISKEBETYDNINGER>
    <KLINISKBETYDNING><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><Forkortelse>FCT</Forkortelse><Navn>Fictional significance term</Navn><Tekst>Fictional significance explanation.</Tekst><Sorteringsnr>1</Sorteringsnr></KLINISKBETYDNING>
  </KLINISKEBETYDNINGER>
  <DOKUMENTATIONSGRADER>
    <DOKUMENTATIONSGRAD><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><Forkortelse>FD1</Forkortelse><Navn>Fictional documentation term</Navn><Tekst>Fictional documentation explanation.</Tekst><Sorteringsnr>1</Sorteringsnr></DOKUMENTATIONSGRAD>
    <DOKUMENTATIONSGRAD><ID_Dokumentationsgrad>FICT-DOC-2</ID_Dokumentationsgrad><Forkortelse>FD2</Forkortelse><Navn>Fictional documentation term</Navn><Tekst>Fictional documentation explanation.</Tekst><Sorteringsnr>2</Sorteringsnr></DOKUMENTATIONSGRAD>
  </DOKUMENTATIONSGRADER>
  <REKOMMANDATIONER>
    <REKOMMANDATION><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Fictional recommendation category.</Tekst><Sorteringsnr>1</Sorteringsnr></REKOMMANDATION>
    <REKOMMANDATION><ID_Rekommandation>FICT-REC-2</ID_Rekommandation><Tekst>Fictional recommendation category.</Tekst><Sorteringsnr>2</Sorteringsnr></REKOMMANDATION>
  </REKOMMANDATIONER>
  <CYP_NAVNE></CYP_NAVNE>
  <CYP_EGENSKABER></CYP_EGENSKABER>
  <CYP_KILDER></CYP_KILDER>
  <LINKSTEDER></LINKSTEDER>
  <LINKTYPER></LINKTYPER>
  <LINKS></LINKS>
</UDTRAEK>`;
}

function writeFictionalXml(xml: string | Buffer): string {
  const directory = mkdtempSync(join(tmpdir(), 'intermed-pidb-preflight-'));
  const path = join(directory, 'fictional-pidb.xml');
  writeFileSync(path, xml);
  return path;
}

function replaceLast(
  value: string,
  search: string,
  replacement: string,
): string {
  const index = value.lastIndexOf(search);
  if (index === -1) throw new Error('test fixture replacement is missing');
  return (
    value.slice(0, index) + replacement + value.slice(index + search.length)
  );
}

async function validateXml(
  xml: string | Buffer,
  options: PidbV3PreflightOptions = {},
) {
  const path = writeFictionalXml(xml);
  try {
    return await validatePidbV3PreflightFile(path, options);
  } finally {
    rmSync(join(path, '..'), { recursive: true, force: true });
  }
}

async function expectPreflightError(
  xml: string | Buffer,
  code: string,
  options: PidbV3PreflightOptions = {},
): Promise<void> {
  await expect(validateXml(xml, options)).rejects.toMatchObject({ code });
}

describe('production-shaped PIDB V3 preflight', () => {
  it('runs as a local CLI against an explicit absolute file', () => {
    const path = writeFictionalXml(productionShapedXml());
    try {
      const output = execFileSync(
        process.execPath,
        ['scripts/pidb-v3-preflight.ts', path],
        { cwd: process.cwd(), encoding: 'utf8' },
      );
      const report = JSON.parse(output) as { reportVersion?: string };
      expect(report.reportVersion).toBe('pidb-v3-preflight-report-v1');
    } finally {
      rmSync(join(path, '..'), { recursive: true, force: true });
    }
  });

  it('reports deterministic aggregate structure, joins, pair collisions and gaps without emitting content', async () => {
    const first = await validateXml(productionShapedXml());
    const second = await validateXml(productionShapedXml());

    expect(first).toEqual(second);
    expect(first.reportVersion).toBe('pidb-v3-preflight-report-v1');
    expect(first.input.bytes).toBe(Buffer.byteLength(productionShapedXml()));
    expect(first.input.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(first.input.encoding).toBe('utf-8');
    expect(first.input.rootVersion).toBe('V3');
    expect(first.input.includeConsumerFields).toBe(false);
    expect(first.input.rootNameAttributePresent).toBe(true);
    expect(first.input.undeclaredRootAttributeCount).toBe(1);

    expect(first.structure.elements).toBeGreaterThan(100);
    expect(first.structure.uniqueElementPaths).toBeGreaterThan(40);
    expect(first.structure.documentedTopLevelSectionsMissing).toBe(0);
    expect(first.structure.unexpectedTopLevelSections).toBe(0);
    expect(first.structure.rowsBySection.STOFFER).toBe(3);
    expect(first.structure.rowsBySection.INTERAKTIONER).toBe(2);
    expect(first.structure.rowsBySection.NIVEAU2ER).toBe(2);
    expect(first.structure.rowsBySection.NIVEAU3ER).toBe(3);
    expect(first.structure.rowsBySection.REFERENCER).toBe(2);

    expect(first.identities.substances).toEqual({
      rows: 3,
      uniqueIds: 3,
      duplicateIdRows: 0,
      missingIdRows: 0,
    });
    expect(first.identities.interactions).toEqual({
      rows: 2,
      uniqueIds: 2,
      duplicateIdRows: 0,
      missingIdRows: 0,
    });
    expect(first.identities.level2).toEqual({
      rows: 2,
      uniqueIds: 2,
      duplicateIdRows: 0,
      missingIdRows: 0,
    });
    expect(first.identities.level3).toEqual({
      rows: 3,
      uniqueIds: 3,
      duplicateIdRows: 0,
      missingIdRows: 0,
    });

    expect(first.joins.level3RowsWithMissingSubstanceReference).toBe(0);
    expect(first.joins.level3RowsWithUnknownSubstanceReference).toBe(0);
    expect(first.joins.level3RowsWithMissingLevel2Reference).toBe(0);
    expect(first.joins.level3RowsWithUnknownLevel2Reference).toBe(0);
    expect(first.joins.level2RowsWithMissingInteractionReference).toBe(0);
    expect(first.joins.level2RowsWithUnknownInteractionReference).toBe(0);
    expect(first.joins.referenceLinksWithUnknownInteractionReference).toBe(0);
    expect(first.joins.referenceLinksWithUnknownReference).toBe(0);

    expect(first.vocabularies.level3RowsWithUnknownDocumentationCode).toBe(0);
    expect(
      first.vocabularies.level3RowsWithUnknownClinicalSignificanceCode,
    ).toBe(0);
    expect(first.vocabularies.level3RowsWithUnknownRecommendationCode).toBe(0);

    expect(first.pairAnalysis.uniqueUnorderedSubstancePairs).toBe(2);
    expect(first.pairAnalysis.rowsExcludedFromPairAnalysis).toBe(0);
    expect(first.pairAnalysis.duplicatePairGroups).toBe(1);
    expect(first.pairAnalysis.rowsInDuplicatePairGroups).toBe(2);
    expect(first.pairAnalysis.maxRowsInPairGroup).toBe(2);
    expect(first.pairAnalysis.duplicatePairGroupsPendingClinicalContext).toBe(
      1,
    );
    expect(first.pairAnalysis.groupsWithDistinctLevel2Parents).toBe(1);
    expect(first.pairAnalysis.groupsWithBothSourceOrientations).toBe(1);
    expect(first.pairAnalysis.groupsWithDifferingRecommendationCode).toBe(1);
    expect(
      first.pairAnalysis
        .groupsWithDifferingDocumentationSignificanceRecommendationTuple,
    ).toBe(1);
    expect(first.pairAnalysis.groupsWithDifferingText).toBe(1);

    expect(first.contentGaps.level3RowsWithMissingRecommendationText).toBe(1);
    expect(first.contentGaps.referenceRowsWithNonemptyAbstract).toBe(1);
    expect(first.contentGaps.level3RowsWithExplicitLifecycleOrStatusField).toBe(
      0,
    );

    expect(first.issues.map((issue) => issue.code)).toEqual([
      'legacy-xsd-undeclared-root-attribute',
      'duplicate-unordered-substance-pair-groups',
      'missing-recommendation-text',
      'explicit-lifecycle-unavailable',
    ]);

    const serialized = JSON.stringify(first);
    expect(serialized).not.toContain('FICT-STOF-A');
    expect(serialized).not.toContain('FICT-L3-1');
    expect(serialized).not.toContain('Fictional first pair text');
    expect(serialized).not.toContain('Fictional abstract placeholder');
    expect(serialized).not.toContain('fictional-pidb.xml');
  });

  it('counts dangling level2, interaction, substance, reference and vocabulary joins', async () => {
    const xml = productionShapedXml()
      .replace(
        'FICT-L2-A</ID_Niveau2><ID_Niveau3>FICT-L3-1',
        'FICT-L2-MISSING</ID_Niveau2><ID_Niveau3>FICT-L3-1',
      )
      .replace(
        '<ID_Interaktion>FICT-IA-A</ID_Interaktion><Litteraturgennemgang>',
        '<ID_Interaktion>FICT-IA-MISSING</ID_Interaktion><Litteraturgennemgang>',
      )
      .replace(
        '<ID_Stof2>FICT-STOF-C</ID_Stof2>',
        '<ID_Stof2>FICT-STOF-MISSING</ID_Stof2>',
      )
      .replace(
        '<ID_Reference>FICT-REF-1</ID_Reference></REFERENCETILKNYTNING>',
        '<ID_Reference>FICT-REF-MISSING</ID_Reference></REFERENCETILKNYTNING>',
      )
      .replace(
        '<ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Fictional nonduplicate pair text.',
        '<ID_Dokumentationsgrad>FICT-DOC-MISSING</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-MISSING</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-MISSING</ID_Rekommandation><Tekst>Fictional nonduplicate pair text.',
      );
    const report = await validateXml(xml);

    expect(report.joins.level3RowsWithUnknownLevel2Reference).toBe(1);
    expect(report.joins.level2RowsWithUnknownInteractionReference).toBe(1);
    expect(report.joins.level3RowsWithUnknownSubstanceReference).toBe(1);
    expect(report.joins.referenceLinksWithUnknownReference).toBe(1);
    expect(report.vocabularies.level3RowsWithUnknownDocumentationCode).toBe(1);
    expect(
      report.vocabularies.level3RowsWithUnknownClinicalSignificanceCode,
    ).toBe(1);
    expect(report.vocabularies.level3RowsWithUnknownRecommendationCode).toBe(1);
  });

  it('reports duplicate row identities without dropping either row', async () => {
    const substanceRow =
      '<STOF><ID_Stof>FICT-STOF-C</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictional duplicate substance</Navn><Sortering>4</Sortering><Tekst_XML></Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>';
    const report = await validateXml(
      productionShapedXml().replace('</STOFFER>', substanceRow + '</STOFFER>'),
    );
    expect(report.identities.substances).toEqual({
      rows: 4,
      uniqueIds: 3,
      duplicateIdRows: 1,
      missingIdRows: 0,
    });
    expect(report.issues.map((issue) => issue.code)).toContain(
      'duplicate-source-identity',
    );
  });

  it('rejects a wrong root even when production-shaped attributes are present', async () => {
    await expectPreflightError(
      productionShapedXml()
        .replace('<UDTRAEK ', '<NOTUDTRAEK ')
        .replace('</UDTRAEK>', '</NOTUDTRAEK>'),
      'wrong-root',
    );
  });

  it('accepts UTF-8 input when the optional encoding declaration is absent', async () => {
    const report = await validateXml(
      productionShapedXml().replace(' encoding="utf-8"', ''),
    );
    expect(report.input.encoding).toBe('utf-8');
    expect(report.structure.rowsBySection.NIVEAU3ER).toBe(3);
  });

  it('reports duplicated captured row fields instead of silently selecting one', async () => {
    const duplicated =
      '<ID_Stof>FICT-STOF-A</ID_Stof><ID_Stof>FICT-STOF-A</ID_Stof>';
    const report = await validateXml(
      productionShapedXml().replace(
        '<ID_Stof>FICT-STOF-A</ID_Stof>',
        duplicated,
      ),
    );
    expect(report.structure.rowsWithDuplicateCapturedFields).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain(
      'duplicate-captured-row-field',
    );
  });

  it('rejects consumer or unsupported-version exports before reading records', async () => {
    await expectPreflightError(
      productionShapedXml().replace(
        'iIncludeBorgerFelter="False"',
        'iIncludeBorgerFelter="True"',
      ),
      'unsupported-consumer-context',
    );
    await expectPreflightError(
      productionShapedXml().replace('version="V3"', 'version="V2"'),
      'unsupported-version',
    );
    await expectPreflightError(
      productionShapedXml().replace(' iIncludeBorgerFelter="False"', ''),
      'unsupported-consumer-context',
    );
  });

  it('rejects an entity reference that appears to cross a markup boundary', async () => {
    await expectPreflightError(
      productionShapedXml().replace(
        'Fictional review placeholder.</Litteraturgennemgang><Klasseeffekt>Fictional',
        'Fictional &am</Litteraturgennemgang><Klasseeffekt>p;Fictional',
      ),
      'malformed-entity',
    );
  });

  it('does not treat text split by markup as a forbidden CDATA terminator', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        'Fictional review placeholder.</Litteraturgennemgang><Klasseeffekt>Fictional',
        'Fictional ]]</Litteraturgennemgang><Klasseeffekt>>Fictional',
      ),
    );
    expect(report.structure.rowsBySection.NIVEAU2ER).toBe(2);
  });

  it('accepts whitespace before a self-closing empty field tag', async () => {
    const report = await validateXml(
      productionShapedXml().replace('<Dosis></Dosis>', '<Dosis />'),
    );
    expect(report.structure.rowsBySection.STOFFER).toBe(3);
  });

  it('keeps valid CDATA text literal inside captured fields', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        '<Tekst>Fictional first pair text.</Tekst>',
        '<Tekst><![CDATA[Fictional & raw text]]></Tekst>',
      ),
    );
    expect(report.pairAnalysis.uniqueUnorderedSubstancePairs).toBe(2);
  });

  it('does not decode entity-looking text inside CDATA', async () => {
    const report = await validateXml(
      productionShapedXml()
        .replace(
          '<Tekst>Fictional first pair text.</Tekst>',
          '<Tekst>A &amp; B</Tekst>',
        )
        .replace(
          '<Tekst>Fictional second pair text.</Tekst>',
          '<Tekst><![CDATA[A &amp; B]]></Tekst>',
        ),
    );
    expect(report.pairAnalysis.groupsWithDifferingText).toBe(1);
  });

  it('accepts a CDATA opener split across a stream chunk boundary', async () => {
    const xml = productionShapedXml();
    const marker = 'Fictional first pair text.';
    const prefixBytes = Buffer.byteLength(xml.slice(0, xml.indexOf(marker)));
    const paddingLength = 65534 - prefixBytes;
    expect(paddingLength).toBeGreaterThan(0);
    const report = await validateXml(
      xml.replace(
        marker,
        'x'.repeat(paddingLength) + '<![CDATA[' + marker + ']]>',
      ),
    );
    expect(report.input.bytes).toBeGreaterThan(65536);
  });

  it('detects an explicit lifecycle/status field without capturing its content', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        '<ID_Niveau3>FICT-L3-1</ID_Niveau3><ID_Dokumentationsgrad>',
        '<ID_Niveau3>FICT-L3-1</ID_Niveau3><Status>fictional-status</Status><ID_Dokumentationsgrad>',
      ),
    );
    expect(
      report.contentGaps.level3RowsWithExplicitLifecycleOrStatusField,
    ).toBe(1);
  });

  it('enforces the parser bound on unfinished markup before the file end', async () => {
    await expectPreflightError(
      productionShapedXml().replace('</UDTRAEK>', '<!--' + 'x'.repeat(70000)),
      'input-too-large',
    );
  });

  it('rejects unsafe DTD/entity constructs and malformed XML without evaluating input', async () => {
    await expectPreflightError(
      productionShapedXml().replace(
        '<NIVEAU2ER>',
        '<!DOCTYPE UDTRAEK [<!ENTITY fictional "x">]><NIVEAU2ER>',
      ),
      'unsafe-xml-construct',
    );
    await expectPreflightError(
      productionShapedXml().replace(
        'Fictional first pair text.',
        'Fictional &undefinedEntity; text.',
      ),
      'malformed-entity',
    );
    await expectPreflightError(
      productionShapedXml().replace('</UDTRAEK>', '</NIVEAU3ER></UDTRAEK>'),
      'malformed-xml',
    );
  });

  it('counts recommendation-text differences when main pair text matches', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        '<Tekst>Fictional second pair text.</Tekst>',
        '<Tekst>Fictional first pair text.</Tekst>',
      ),
    );
    expect(report.pairAnalysis.groupsWithDifferingText).toBe(1);
  });

  it('counts main-text differences when recommendation text matches', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        '<Rekommandationstekst>Fictional second recommendation text.</Rekommandationstekst>',
        '<Rekommandationstekst>Fictional first recommendation text.</Rekommandationstekst>',
      ),
    );
    expect(report.pairAnalysis.groupsWithDifferingText).toBe(1);
  });

  it('treats pair text tuples as equal after boundary whitespace trimming', async () => {
    const report = await validateXml(
      productionShapedXml()
        .replace(
          '<Tekst>Fictional second pair text.</Tekst>',
          '<Tekst>\n  Fictional first pair text.\t</Tekst>',
        )
        .replace(
          '<Rekommandationstekst>Fictional second recommendation text.</Rekommandationstekst>',
          '<Rekommandationstekst>  Fictional first recommendation text.\n</Rekommandationstekst>',
        ),
    );
    expect(report.pairAnalysis.groupsWithDifferingText).toBe(0);
  });

  it('uses collision-safe tuple semantics for pair text comparison', async () => {
    const report = await validateXml(
      productionShapedXml()
        .replace(
          '<Tekst>Fictional first pair text.</Tekst>',
          '<Tekst>A</Tekst>',
        )
        .replace(
          '<Rekommandationstekst>Fictional first recommendation text.</Rekommandationstekst>',
          '<Rekommandationstekst>BC</Rekommandationstekst>',
        )
        .replace(
          '<Tekst>Fictional second pair text.</Tekst>',
          '<Tekst>AB</Tekst>',
        )
        .replace(
          '<Rekommandationstekst>Fictional second recommendation text.</Rekommandationstekst>',
          '<Rekommandationstekst>C</Rekommandationstekst>',
        ),
    );
    expect(report.pairAnalysis.groupsWithDifferingText).toBe(1);
  });

  it('reports blank and absent identities across rows and vocabulary terms', async () => {
    const blankReport = await validateXml(
      productionShapedXml().replace(
        '<ID_Niveau3>FICT-L3-3</ID_Niveau3>',
        '<ID_Niveau3></ID_Niveau3>',
      ),
    );
    expect(blankReport.identities.level3).toEqual({
      rows: 3,
      uniqueIds: 2,
      duplicateIdRows: 0,
      missingIdRows: 1,
    });
    expect(blankReport.issues.map((issue) => issue.code)).toContain(
      'missing-source-identity',
    );

    const absentReport = await validateXml(
      productionShapedXml().replace('<ID_Niveau3>FICT-L3-3</ID_Niveau3>', ''),
    );
    expect(absentReport.identities.level3.missingIdRows).toBe(1);
    expect(absentReport.issues.map((issue) => issue.code)).toContain(
      'missing-source-identity',
    );

    const vocabularyReport = await validateXml(
      productionShapedXml().replace(
        '<REKOMMANDATION><ID_Rekommandation>FICT-REC-2</ID_Rekommandation>',
        '<REKOMMANDATION><ID_Rekommandation></ID_Rekommandation>',
      ),
    );
    expect(vocabularyReport.identities.recommendationTerms).toEqual({
      rows: 2,
      uniqueIds: 1,
      duplicateIdRows: 0,
      missingIdRows: 1,
    });
  });

  it('flags unexpected direct row shapes in analyzed sections', async () => {
    const opened = productionShapedXml().replace(
      '<NIVEAU3><ID_Niveau2>FICT-L2-A</ID_Niveau2><ID_Niveau3>FICT-L3-3',
      '<UNKNOWN_ROW><ID_Niveau2>FICT-L2-A</ID_Niveau2><ID_Niveau3>FICT-L3-3',
    );
    const report = await validateXml(
      replaceLast(opened, '</NIVEAU3>', '</UNKNOWN_ROW>'),
    );
    expect(report.structure.rowsBySection.NIVEAU3ER).toBe(3);
    expect(report.identities.level3.rows).toBe(2);
    expect(report.structure.unexpectedRowsInAnalyzedSections).toBe(1);
    expect(report.issues.map((issue) => issue.code)).toContain(
      'unexpected-row-shape',
    );
  });

  it('flags nested markup in scalar identity leaves instead of concatenating it', async () => {
    const report = await validateXml(
      productionShapedXml().replace(
        '<ID_Stof>FICT-STOF-A</ID_Stof>',
        '<ID_Stof>FICT-<X>STOF</X>-A</ID_Stof>',
      ),
    );
    expect(report.structure.scalarFieldsWithNestedMarkup).toBe(1);
    expect(report.identities.substances).toEqual({
      rows: 3,
      uniqueIds: 2,
      duplicateIdRows: 0,
      missingIdRows: 1,
    });
    expect(report.issues.map((issue) => issue.code)).toContain(
      'nested-markup-in-scalar-field',
    );

    const codeReport = await validateXml(
      productionShapedXml().replace(
        '<ID_Rekommandation>FICT-REC-1</ID_Rekommandation>',
        '<ID_Rekommandation>FICT-<X>REC</X>-1</ID_Rekommandation>',
      ),
    );
    expect(codeReport.structure.scalarFieldsWithNestedMarkup).toBe(1);
    expect(
      codeReport.vocabularies.level3RowsWithMissingRecommendationCode,
    ).toBe(1);
  });

  it('accepts scalar CDATA and legitimate mixed prose controls', async () => {
    const scalarReport = await validateXml(
      productionShapedXml().replace(
        '<ID_Stof>FICT-STOF-A</ID_Stof>',
        '<ID_Stof><![CDATA[FICT-STOF-A]]></ID_Stof>',
      ),
    );
    expect(scalarReport.identities.substances.uniqueIds).toBe(3);
    expect(scalarReport.structure.scalarFieldsWithNestedMarkup).toBe(0);

    const proseReport = await validateXml(
      productionShapedXml().replace(
        '<Tekst>Fictional first pair text.</Tekst>',
        '<Tekst>Fictional <b>first</b> pair text.</Tekst>',
      ),
    );
    expect(proseReport.pairAnalysis.uniqueUnorderedSubstancePairs).toBe(2);
  });

  it('rejects mismatched declaration quotes and accepts valid declarations', async () => {
    await expectPreflightError(
      productionShapedXml().replace('version="1.0"', 'version="1.0\''),
      'malformed-xml',
    );
    const report = await validateXml(
      productionShapedXml().replace('version="1.0"', "version='1.0'"),
    );
    expect(report.input.rootVersion).toBe('V3');
  });

  it('rejects non-XML whitespace outside the root and accepts document whitespace', async () => {
    await expectPreflightError(
      productionShapedXml() + '\u00a0',
      'malformed-xml',
    );
    const report = await validateXml(productionShapedXml() + ' \t\n');
    expect(report.structure.rowsBySection.NIVEAU3ER).toBe(3);
  });

  it('rejects Windows UNC and device-namespace paths lexically before file access', async () => {
    const slash = String.fromCharCode(92);
    const unc = `${slash}${slash}example.invalid${slash}share${slash}fictional.xml`;
    const forwardUnc = '//example.invalid/share/fictional.xml';
    const device = `${slash}${slash}?${slash}C:${slash}fictional.xml`;
    const deviceUnc = `${slash}${slash}?${slash}UNC${slash}example.invalid${slash}share${slash}fictional.xml`;
    expect(win32.isAbsolute(unc)).toBe(true);
    for (const path of [unc, forwardUnc, device, deviceUnc]) {
      let code = '';
      try {
        validatePidbV3LocalPathLexically(path, 'win32');
      } catch (error) {
        code = (error as { code?: string }).code ?? '';
      }
      expect(code).toBe('invalid-local-file');
    }
    expect(() =>
      validatePidbV3LocalPathLexically(`C:${slash}fictional.xml`, 'win32'),
    ).not.toThrow();
    expect(() =>
      validatePidbV3LocalPathLexically('C:/fictional.xml', 'win32'),
    ).not.toThrow();
    expect(() =>
      validatePidbV3LocalPathLexically('/tmp/fictional.xml', 'darwin'),
    ).not.toThrow();
    let posixNetworkCode = '';
    try {
      validatePidbV3LocalPathLexically(forwardUnc, 'darwin');
    } catch (error) {
      posixNetworkCode = (error as { code?: string }).code ?? '';
    }
    expect(posixNetworkCode).toBe('invalid-local-file');
    await expect(validatePidbV3PreflightFile(unc)).rejects.toMatchObject({
      code: 'invalid-local-file',
    });
  });

  it('enforces local explicit-file and size/hash boundaries', async () => {
    await expect(
      validatePidbV3PreflightFile('relative-fictional.xml'),
    ).rejects.toMatchObject({ code: 'invalid-local-file' });
    await expectPreflightError(productionShapedXml(), 'input-too-large', {
      maxFileBytes: 1024,
    });
    await expectPreflightError(
      productionShapedXml(),
      'input-metadata-mismatch',
      {
        expectedBytes: Buffer.byteLength(productionShapedXml()) + 20,
      },
    );
    await expectPreflightError(
      productionShapedXml(),
      'input-metadata-mismatch',
      {
        expectedSha256: '0'.repeat(64),
      },
    );
  });

  it('parses entities across realistic stream chunk boundaries', async () => {
    const xml = productionShapedXml();
    const marker = 'Fictional first pair text.';
    const prefixBytes = Buffer.byteLength(xml.slice(0, xml.indexOf(marker)));
    const paddingLength = 65535 - prefixBytes;
    expect(paddingLength).toBeGreaterThan(0);
    const report = await validateXml(
      xml.replace(marker, 'x'.repeat(paddingLength) + '&amp;'),
    );
    expect(report.input.bytes).toBeGreaterThan(65536);
    expect(report.pairAnalysis.uniqueUnorderedSubstancePairs).toBe(2);
  });

  it('supports the documented Latin-1 declaration without network or external entities', async () => {
    const latin1Xml = productionShapedXml()
      .replace('encoding="utf-8"', 'encoding="ISO-8859-1"')
      .replace('Fictional substance A', 'Fictional substance æ');
    const bytes = Buffer.from(latin1Xml, 'latin1');
    const report = await validateXml(bytes);
    expect(report.input.encoding).toBe('iso-8859-1');
    expect(report.structure.rowsBySection.STOFFER).toBe(3);
  });
});
