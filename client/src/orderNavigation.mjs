export function orderEntryPath(user, businessId, serviceId) {
  const checkout = `/checkout?${new URLSearchParams({ business: businessId, service: serviceId })}`;
  if (user) return checkout;
  return `/auth?mode=signup&next=${encodeURIComponent(checkout)}`;
}
