import { z } from 'zod';

/**
 * A delivery address in parts. The region is the delivery area (it sets the fee), so it is not
 * here. The parts are stored in their own columns, and `address` keeps them joined into one line
 * for WhatsApp and email messages, delivery slips and anything that reads the old single field.
 */
export const AddressParts = z.object({
  street: z.string().trim().min(2, 'Enter the street.').max(150),
  building: z.string().trim().min(1, 'Enter the building.').max(100),
  floor: z.string().trim().min(1, 'Enter the floor.').max(30),
  referencePoint: z.string().trim().min(2, 'Enter a reference point.').max(150),
});
export type AddressParts = z.infer<typeof AddressParts>;

const PART_KEYS = ['street', 'building', 'floor', 'referencePoint'] as const;

/** The parts optional, so a body can carry them or the old single `address` instead. */
export const OptionalAddressParts = {
  street: z.string().trim().max(150).optional(),
  building: z.string().trim().max(100).optional(),
  floor: z.string().trim().max(30).optional(),
  referencePoint: z.string().trim().max(150).optional(),
};

/**
 * One line: "Riad El Solh St, Bizri Bldg, Floor 3, near the Hammoud hospital". People often type
 * the reference point as "Near the ..." themselves, so "near" is added only when it is missing.
 */
export function composeAddress(p: AddressParts): string {
  const ref = /^(near|next to|opposite|behind|facing|beside)\b/i.test(p.referencePoint) ? p.referencePoint : `near ${p.referencePoint}`;
  return `${p.street}, ${p.building}, Floor ${p.floor}, ${ref}`;
}

export const addressColumns = (p: AddressParts) => ({ street: p.street, building: p.building, floor: p.floor, reference_point: p.referencePoint });
export const noAddressColumns = { street: null, building: null, floor: null, reference_point: null };

/** True when the body carries any of the parts. */
export const hasParts = (b: Partial<Record<(typeof PART_KEYS)[number], string | undefined>>) => PART_KEYS.some((k) => b[k] !== undefined);

/**
 * Refinement for a body with the optional parts: parts sent must all be valid (every part
 * required, with a message on that field); with `requireOne`, a body with neither the parts nor
 * `address` is refused.
 */
export function checkAddress(requireOne: boolean) {
  return (b: Partial<Record<(typeof PART_KEYS)[number], string | undefined>> & { address?: string }, ctx: z.RefinementCtx) => {
    if (!hasParts(b) && (b.address !== undefined || !requireOne)) return;
    const r = AddressParts.safeParse(Object.fromEntries(PART_KEYS.map((k) => [k, b[k] ?? ''])));
    if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
  };
}

/** The parts from a body already checked with checkAddress, or null when it sent none. */
export function partsOf(b: Partial<Record<(typeof PART_KEYS)[number], string | undefined>>): AddressParts | null {
  if (!hasParts(b)) return null;
  return AddressParts.parse(Object.fromEntries(PART_KEYS.map((k) => [k, b[k] ?? ''])));
}
