/**
 * One handler per registered operation (Control §2.3): the record type makes
 * the build fail if a registered operation lacks a handler or a handler is unregistered.
 */
import type {Handlers} from './ops/types.ts';
import {acquire} from './ops/acquire.ts';
import {check} from './ops/check.ts';
import {index} from './ops/index.ts';
import {cleanup, extract, remove} from './ops/lifecycle.ts';
import {prepare, restore} from './ops/prepare.ts';
import {record, supersede} from './ops/record.ts';
import {register} from './ops/register.ts';
import {division, scheme} from './ops/structure.ts';

export const HANDLERS: Handlers = {
  register,
  acquire,
  record,
  supersede,
  prepare,
  restore,
  check,
  index,
  division,
  scheme,
  extract,
  remove,
  cleanup,
};
