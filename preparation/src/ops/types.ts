import type {OperationName, Step} from '@css/control/registry';
import type {Context, Rec} from '../context.ts';

/** One handler per registered operation; it returns extra step-result fields. */
export type Handler = (ctx: Context, step: Step) => Promise<Rec | void>;
export type Handlers = Record<OperationName, Handler>;

/** A step's arguments as the registry validated them. */
export const args = <T>(step: Step) => step.args as T;
