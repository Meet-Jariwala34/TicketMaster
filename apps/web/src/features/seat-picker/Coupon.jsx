import React from 'react';
import {Tag} from 'lucide-react';
import {money} from './api';

export function Savings({offer,remove,disabled}) {
  if (!offer?.couponCode) return null;
  return <div className="coupon-summary">
    <div><span>Subtotal</span><b>{money(offer.currency,offer.subtotalMinor)}</b></div>
    <div className="coupon-saving"><span><Tag size={16}/>{offer.couponCode}</span>
      <b>−{money(offer.currency,offer.couponDiscountMinor)}</b></div>
    {remove && <button type="button" className="link" onClick={remove} disabled={disabled}>Remove coupon</button>}
  </div>;
}

export function Coupon({code,change,apply,disabled,error}) {
  return <form className="coupon-entry" onSubmit={e=>{e.preventDefault();apply();}}>
    <label htmlFor="coupon"><Tag size={16}/>Coupon code</label>
    <div>
      <input id="coupon" maxLength={40} value={code} placeholder="Enter code" autoComplete="off"
        spellCheck={false} disabled={disabled} aria-invalid={!!error} aria-describedby="coupon-help"
        onChange={e=>change(e.target.value)}/>
      <button disabled={disabled || !code.trim()}>Apply</button>
    </div>
    <p id="coupon-help" className={error?'warning':'muted text-xs'} role={error?'alert':undefined}>
      {error || 'Apply one code before creating your order.'}</p>
  </form>;
}
