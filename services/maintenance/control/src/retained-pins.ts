import type {D1Database} from './d1.ts';
import type {Recipe} from './contracts.ts';

interface RetainedPin {
  locator: string;
  sha256: string;
  byte_count: number;
}

interface SourceInput {
  source_revision: string;
  component: string;
}

/** The reviewed recipe identifies each component; the registry supplies only exact admitted bytes. */
async function pinOf(
  db: D1Database,
  input: SourceInput,
): Promise<RetainedPin | null> {
  return db
    .prepare(
      `SELECT o.locator, o.sha256, o.byte_count FROM control_original o
    JOIN eligible_component c ON c.id = o.component_id
    WHERE c.source_revision_id = ? AND c.component = ?`,
    )
    .bind(input.source_revision, input.component)
    .first<RetainedPin>();
}

async function pinsOf(db: D1Database, inputs: SourceInput[]) {
  const pins: Record<string, RetainedPin> = {};
  for (const input of inputs) {
    const pin = await pinOf(db, input);
    if (!pin)
      return `No admitted retained original for ${input.source_revision} ${input.component}`;
    pins[input.source_revision] = pin;
  }
  return pins;
}

export async function retainedPins(
  db: D1Database,
  recipe: Recipe,
): Promise<Record<string, unknown> | string> {
  const params = recipe.parameters ?? {};
  if (recipe.adapter?.name === 'direct-retained') {
    if (params.kind === 'aid') {
      const originals = await pinsOf(db, params.sources as SourceInput[]);
      return typeof originals === 'string' ? originals : {originals};
    }
    const original = await pinOf(db, params as unknown as SourceInput);
    return original
      ? {original}
      : 'No admitted retained original for the recipe';
  }
  if (
    recipe.adapter?.name === 'stepbible-direct' &&
    Array.isArray(params.lexicon_inputs)
  ) {
    const lexicon_originals = await pinsOf(
      db,
      params.lexicon_inputs as SourceInput[],
    );
    return typeof lexicon_originals === 'string'
      ? lexicon_originals
      : {lexicon_originals};
  }
  return {};
}
