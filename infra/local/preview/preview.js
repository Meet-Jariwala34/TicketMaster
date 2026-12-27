const find = selector => document.querySelector(selector);
function node(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}
for (let r=75; r<178; r+=5) {
  const circle = document.createElementNS('http://www.w3.org/2000/svg','circle');
  for (const [attr, value] of Object.entries({ cx:206, cy:160, r })) circle.setAttribute(attr, value);
  find('#rings').append(circle);
}
async function get(path) {
  const response = await fetch('/api/v1/'+path, { credentials:'omit', signal:AbortSignal.timeout(8000) });
  if (!response.ok) throw Error(response.status===404 ? 'No published show found. Check the event ID and publication status.' : 'Unable to load the listing.');
  return response.json();
}
const compare = new Intl.Collator('en', {numeric:true}).compare;
function renderSeats(seats, partial) {
  const map = find('#seating');
  map.replaceChildren(node('div','Stage','stage'));
  const available = seats.filter(s => s.available).length;
  find('#count').textContent = available+' of '+seats.length+(partial ? ' loaded seats available' : ' available');
  const firstRow = new Map();
  for (const {section, row} of seats) {
    if (!firstRow.has(section) || compare(row, firstRow.get(section)) < 0) firstRow.set(section,row);
  }
  seats.sort((a,b) => compare(firstRow.get(a.section),firstRow.get(b.section))
    || compare(a.section,b.section) || compare(a.row,b.row) || compare(a.label,b.label));
  let section, row, line;
  for (const seat of seats) {
    if (section !== seat.section) {
      section = seat.section;
      map.append(node('div', section, 'section'));
      row = null;
    }
    if (row !== seat.row) {
      row = seat.row;
      line = node('div','','row');
      map.append(line);
    }
    const label = seat.row + seat.label;
    const chair = node('span',label,'seat');
    if (!seat.available) chair.classList.add('taken');
    if (seat.accessible) chair.classList.add('access');
    chair.title = [section,label,seat.available?'Available':'Unavailable',seat.accessible?'Accessible':''].join(' ').trim();
    chair.setAttribute('aria-label',chair.title);
    line.append(chair);
  }
}
let current = 0;
function select(show, button) {
  const request = ++current;
  for (const item of find('#times').children) item.setAttribute('aria-pressed', item===button);
  find('#address').textContent = [show.venue, show.address, show.city, show.timeZone].join(' · ');
  const currency = new Intl.NumberFormat('en-IN',{style:'currency',currency:show.currency});
  const divisor = 10 ** currency.resolvedOptions().maximumFractionDigits;
  find('#prices').replaceChildren(...show.tiers.map(tier => {
    const item = node('li',tier.section);
    item.append(node('b',currency.format(tier.priceMinor/divisor)));
    return item;
  }));
  find('#count').textContent = show.salesOpen ? 'Loading…' : 'Sales closed';
  find('#seating').textContent = '';
  const more = find('#more');
  more.hidden = true;
  const seats = [];
  let cursor;
  async function load() {
    more.hidden = true;
    try {
      const data = await get('performances/'+show.id+'/seats?limit=200'+(cursor?'&cursor='+cursor:''));
      if (current!==request) return;
      seats.push(...data.items);
      cursor = data.nextCursor;
      renderSeats(seats, Boolean(cursor));
      more.hidden = !cursor;
    } catch {
      if (current!==request) return;
      find('#count').textContent = 'Could not load seats. Select a time to retry.';
    }
  }
  more.onclick = load;
  load();
}
async function run() {
  const id = new URLSearchParams(location.search).get('event') || '00000000-0000-4000-8000-000000000030';
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error('Enter a valid event ID in the event query parameter.');
  const [event,{items}] = await Promise.all([get('events/'+id), get('events/'+id+'/performances?limit=50')]);
  if (!items.length) throw Error('There are no public showtimes yet.');
  find('#type').textContent = event.category;
  find('h1').textContent = event.title;
  find('#host').textContent = 'Presented by '+event.hostName;
  find('#credit').textContent = event.metadata.performers?.join(' · ') || event.description || event.hostName;
  for (const show of items) {
    const date = new Intl.DateTimeFormat('en-IN',{
      dateStyle:'medium',timeStyle:'short',timeZone:show.timeZone
    }).format(new Date(show.startsAt));
    const button = node('button','');
    button.append(node('b',date),node('span',show.city+' · '+show.hall+' · '+(show.salesOpen?'On sale':'Sales closed')));
    button.onclick = () => select(show,button);
    find('#times').append(button);
  }
  find('#message').hidden = true;
  find('article').hidden = false;
  const preferred = new URLSearchParams(location.search).get('show');
  const index = Math.max(0, items.findIndex(item => item.id===preferred));
  select(items[index], find('#times').children[index]);
}
run().catch(error => { find('#message').textContent = error.message; });
