revoke all on function public.submit_news(uuid,text,text,uuid,text,timestamptz,text,uuid[],boolean)
  from public, anon, authenticated;
grant execute on function public.submit_news(uuid,text,text,uuid,text,timestamptz,text,uuid[],boolean)
  to authenticated;
