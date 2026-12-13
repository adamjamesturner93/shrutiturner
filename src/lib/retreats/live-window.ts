export function retreatRoomExpiresAt(endsAt: Date, accessEndsAt?: Date | null) {
  const deadline = endsAt.getTime() + 60 * 60 * 1000;
  return new Date(Math.min(deadline, accessEndsAt?.getTime() ?? Infinity));
}
