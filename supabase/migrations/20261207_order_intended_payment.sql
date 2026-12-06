-- Store the customer's selected payment method at order creation.
create or replace function public.create_laundry_order(
  p_customer_name text,p_customer_phone text,p_customer_id uuid,p_service_name text,
  p_weight_kg numeric,p_notes text,p_discount numeric,p_owner_override boolean,p_items jsonb,
  p_payment_method text
) returns public.orders
language plpgsql security definer set search_path=public as $$
declare
  v_order public.orders%rowtype;
begin
  if p_payment_method is not null and p_payment_method not in ('Cash','QRIS','Transfer','EDC') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;
  v_order := public.create_laundry_order(
    p_customer_name,p_customer_phone,p_customer_id,p_service_name,
    p_weight_kg,p_notes,p_discount,p_owner_override,p_items
  );
  if p_payment_method is not null then
    update public.orders set metode_pembayaran=p_payment_method where id=v_order.id returning * into v_order;
  end if;
  return v_order;
end;
$$;
revoke all on function public.create_laundry_order(text,text,uuid,text,numeric,text,numeric,boolean,jsonb,text) from public,anon,authenticated;
grant execute on function public.create_laundry_order(text,text,uuid,text,numeric,text,numeric,boolean,jsonb,text) to service_role;
