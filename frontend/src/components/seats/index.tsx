import type { ComponentType } from 'react';
import type { SeatProps } from './Seat';
import { VipSeat, VipIcon } from './VipSeat';
import { FrontRowSeat, FrontRowIcon } from './FrontRowSeat';
import { GaSeat, GaIcon } from './GaSeat';

// Tier name -> the seat component and icon that represent it. Unknown tiers fall back to GA.
const SEATS: Record<string, ComponentType<SeatProps>> = { VIP: VipSeat, 'Front Row': FrontRowSeat, GA: GaSeat };
const ICONS: Record<string, ComponentType> = { VIP: VipIcon, 'Front Row': FrontRowIcon, GA: GaIcon };

export const seatFor = (tier: string) => SEATS[tier] ?? GaSeat;
export const TierIcon = ({ tier }: { tier: string }) => {
  const Icon = ICONS[tier] ?? GaIcon;
  return <Icon />;
};
