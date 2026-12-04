import { Prisma } from '@prisma/client';

export function stockLocationNameMatches(name: Prisma.Sql, pattern: string) {
  // Shelf codes can be entered using visually identical Cyrillic letters.
  const cyrillic = 'АВЕКМНОРСТУХавекмнорстух';
  const latin = 'ABEKMHOPCTYXabekmhopctyx';
  return Prisma.sql`translate(${name}, ${cyrillic}, ${latin})
    ILIKE translate(${pattern}, ${cyrillic}, ${latin})`;
}
