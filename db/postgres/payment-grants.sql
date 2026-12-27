GRANT USAGE ON SCHEMA ticketing TO :runtime;
GRANT EXECUTE ON FUNCTION ticketing.next_payment_event(text), ticketing.settle_payment(text,text,jsonb),
  ticketing.payment_job(text), ticketing.checkout_session(uuid,text,text),
  ticketing.accept_payment_event(text,jsonb), ticketing.finish_refund(uuid,text),
  ticketing.defer_payment_job(text,uuid,int,boolean), ticketing.purge_payment_keys(),
  ticketing.expire_booking_batch() TO :runtime;
