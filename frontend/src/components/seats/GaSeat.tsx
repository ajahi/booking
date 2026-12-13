import { Glyph, SeatButton, type SeatProps } from './Seat';

// To use your own chair icon: put it in frontend/public/icons/ and set this to '/icons/chair.svg'.
const ICON_FILE = '';

export const GaIcon = () => (
  <Glyph file={ICON_FILE}>
    <rect x="7" y="3" width="10" height="8" rx="2" /><rect x="6" y="12" width="12" height="3" rx="1" />
    <rect x="7" y="15" width="2" height="6" /><rect x="15" y="15" width="2" height="6" />
  </Glyph>
);

export const GaSeat = (p: SeatProps) => <SeatButton {...p}><GaIcon /></SeatButton>;
