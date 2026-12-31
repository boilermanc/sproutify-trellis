// Build the reviewed calendar before releasing its migration. The server has
// no runtime dependency on a browser, a live parcel lookup, or a text model.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { frontageIssue, LAND_CALENDAR } from '../../services/autopilot/frontageIssues.ts';

const directory = new URL('../../supabase/migrations/', import.meta.url);
const files = readdirSync(directory).filter(name => name.endsWith('_autopilot_land_series.sql'));
if (files.length !== 1 || LAND_CALENDAR.length !== 104 || new Set(LAND_CALENDAR).size !== 104 ||
  LAND_CALENDAR.some(key => !/^[0-9]{6}$/.test(key))) throw Error('Unexpected property calendar');
const file = new URL(files[0], directory);
const delimiter = '$walks$';
const sql = readFileSync(file, 'utf8');
const parts = sql.split(delimiter);
const rows = LAND_CALENDAR.map((_, n) => JSON.stringify(frontageIssue(n)));
if (parts.length !== 3 || rows.some(row => /\$(?:walks|discover)\$/.test(row))) {
  throw Error('Invalid walkthrough block');
}
parts[1] = '[\n' + rows.join(',\n') + '\n]';
if (sql !== parts.join(delimiter)) writeFileSync(file, parts.join(delimiter));
console.log('Verified ' + rows.length + ' weekly FrontageIQ drafts in ' + files[0]);
