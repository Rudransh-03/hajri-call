/**
 * Dialog steps: which field each question expects. Shared by the dialog and the extractor.
 * Step names are prompt keys (spec §6) so a step is identifiable from TurnResponse.prompts.
 */
import type { Expect } from '@/contracts';

export type Field = 'days' | 'yesno' | 'site' | 'contractor' | 'work_type' | 'which_wrong' | 'name' | 'age' | 'village' | 'state' | 'slot' | 'phone' | 'none';

export const STEP_FIELD: Record<string, Field> = {
  // weekly
  week_days: 'days',
  fix_days: 'days',
  site_days: 'days',
  week_site: 'site',
  confirm_site: 'yesno',
  week_contractor: 'contractor',
  ask_munshi: 'contractor',
  week_more_sites: 'yesno',
  week_is_construction: 'yesno',
  week_work_type: 'work_type',
  readback: 'yesno',
  which_wrong: 'which_wrong',
  eligible_confirm: 'yesno',
  eligible_which: 'yesno',
  code_offer: 'yesno',
  // any flow
  confirm_delete_1: 'yesno',
  confirm_delete_2: 'yesno',
  someone_else: 'yesno',
  ask_better_time: 'slot',
  // onboarding
  consent: 'yesno',
  ask_name: 'name',
  ask_father: 'name',
  ask_age: 'age',
  ask_village: 'village',
  ask_state: 'state',
  ask_slot: 'slot',
  ask_current_site: 'site',
  onboard_readback: 'yesno',
  // day 2
  ask_prior: 'yesno',
  merge_last_site: 'site',
  contractor_consent: 'yesno',
  contractor_phone: 'phone',
  contractor_phone_confirm: 'yesno',
  confirm_alias_site: 'yesno',
  contractor_batch: 'yesno',
  contractor_which: 'name',
};

export function fieldForStep(step: string): Field {
  return STEP_FIELD[step] ?? 'none';
}

export function expectsFor(step: string): Expect {
  const f = fieldForStep(step);
  switch (f) {
    case 'days':
    case 'age':
      return 'number';
    case 'yesno':
      return 'yesno';
    case 'work_type':
      return 'worktype';
    case 'which_wrong':
      return 'which_wrong';
    case 'none':
      return 'none';
    default:
      return 'text';
  }
}
