import {recipeErrors, type Recipe} from './contracts.ts';
import {FileEncodingError, type RecipeFiles} from './github.ts';
import {fetchesOnly} from './recipe-inputs.ts';

/** The recipe file: the scoped directory first, else the original one. */
async function readRecipe(
  github: RecipeFiles,
  id: string,
): Promise<{text: string; legacy: boolean} | {problem: string}> {
  let legacy = false;
  try {
    let text = await github.readFile(`collection/recipes/target/${id}.json`);
    if (text === null) {
      legacy = true;
      text = await github.readFile(`collection/recipes/${id}.json`);
    }
    return text === null
      ? {problem: `recipe ${id} is not on main`}
      : {text, legacy};
  } catch (error) {
    if (error instanceof FileEncodingError)
      return {problem: `recipe ${id} is not valid UTF-8`};
    throw error;
  }
}

/** Read and check the recipe named in the task, from reviewed main. Build recipes are the scoped
 *  ones under `collection/recipes/target`; a fetch recipe may also be one of the original recipes. */
export async function loadRecipe(
  github: RecipeFiles,
  id: unknown,
): Promise<{recipe?: Recipe; problem?: string}> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/.test(id))
    return {problem: 'constraints.recipe must name a reviewed recipe'};
  const read = await readRecipe(github, id);
  if ('problem' in read) return read;
  const {text, legacy} = read;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {problem: `recipe ${id} is not valid JSON`};
  }
  const errors = recipeErrors(value);
  if (errors.length)
    return {
      problem: `recipe ${id} is invalid: ${errors.slice(0, 3).join('; ')}`,
    };
  const recipe = value as Recipe;
  if (legacy && !fetchesOnly(recipe))
    return {
      problem: `recipe ${id} builds with the earlier contract; Control runs build recipes from collection/recipes/target`,
    };
  if (!recipe.units || !recipe.manifest_revision)
    return {
      problem: `recipe ${id} has no units or manifest revision to dispatch`,
    };
  const seen = new Set<string>();
  for (const unit of recipe.units) {
    // Units are listed in dependency order, which also rules out cycles.
    if (
      seen.has(unit.unit_id) ||
      !unit.depends_on.every(dependency => seen.has(dependency))
    )
      return {
        problem: `recipe ${id} unit ${unit.unit_id} is duplicated or depends on a later unit`,
      };
    seen.add(unit.unit_id);
  }
  // A recipe says how to do one step for its source: it fetches or it builds, never both.
  const fetches = recipe.units.filter(unit => unit.kind === 'acquire').length;
  if (fetches && fetches !== recipe.units.length)
    return {
      problem: `recipe ${id} mixes fetch and build units; a recipe does only one of them`,
    };
  return {recipe};
}
