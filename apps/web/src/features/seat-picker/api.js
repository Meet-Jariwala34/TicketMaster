const errors = {
  ACTIVE_BOOKINGS:'Release active holds and wait for upcoming shows, payments and refunds to finish before deleting.',
  MANAGED_ACCOUNT:'Host team members and staff must leave their organization or contact support before deleting.',
  STALE_PROFILE:'Your profile changed in another window. Reload before editing again.',
  COUPON_UNAVAILABLE:'This code is invalid, expired or unavailable for these seats. Try another code or clear it.',
  ORDER_ALREADY_PRICED:'This order already has a final price. Review it before paying.',
  LOGIN_REQUIRED:'Sign in again to continue.',
  INVALID_CSRF:'Your session changed. Refresh the page and sign in again.',
  INVALID_CREDENTIALS:'Check your email and password.',
  EMAIL_IN_USE:'That email is already registered. Try signing in.',
  INVALID_INPUT:'Check the fields and try again.',
  RATE_LIMITED:'Too many attempts. Wait a minute and try again.',
  PRICE_CHANGED:'Prices changed. Refresh and review the latest seat prices.',
  SEAT_LIMIT:'You can hold up to eight seats for this show, including seats already reserved.',
  SEAT_UNAVAILABLE:'Someone else got one of those seats. Check the updated map and choose again.',
  HOLD_EXPIRED:'Your reservation expired. Choose seats again.',
  HOLD_INACTIVE:'This reservation is no longer active.',
  SALES_CLOSED:'Sales are closed for this show.',
  FORBIDDEN:'A buyer account is required to reserve seats.',
  BOOKING_BUSY:'The box office is busy. Try again with the same selection.',
  ORDER_INACTIVE:'This order is no longer payable. Check its current status.',
  TICKET_KEY_MISMATCH:'Ticket verification is unavailable. Please contact support.',
  EVENT_CONFLICT:'A different payment result already arrived. Refresh this order.',
  NOT_FOUND:'This event or reservation is unavailable.',
};
export async function api(path, {method='GET',data,csrf,key,signal}={}) {
  const deadline=AbortSignal.timeout(8000);
  const response=await fetch('/api/v1'+path,{
    method, signal:signal ? AbortSignal.any([deadline,signal]) : deadline,
    headers:{...(data && {'Content-Type':data.thumbnail?'application/vnd.ticketing.draft+json':'application/json'}),
      ...(csrf && {'X-CSRF-Token':csrf}),...(key && {'Idempotency-Key':key})},
    body:JSON.stringify(data)
  });
  if (response.status===204) return null;
  const body=await response.json();
  if (!response.ok) throw Object.assign(new Error(errors[body.error] || 'Request failed. Try again.'),{code:body.error,status:response.status});
  return body;
}
export const message = error => error.code && error.status ? error.message : 'Connection interrupted. Retry to check your reservation.';

export async function session() {
  const [token,user]=await Promise.all([
    api('/csrf'),api('/me').catch(error=>{if(error.status===401) return null; throw error;})
  ]);
  return {user,csrf:token.csrfToken};
}

export function money(currency,minor) {
  const format=new Intl.NumberFormat('en-IN',{style:'currency',currency,trailingZeroDisplay:'stripIfInteger'});
  return format.format(minor/10**format.resolvedOptions().maximumFractionDigits);
}

export function when(show,options) {
  return new Date(show.startsAt).toLocaleString('en-IN',{timeZone:show.timeZone,...options});
}
