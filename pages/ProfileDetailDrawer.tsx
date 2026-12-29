import { profileDisplayName } from '../services/profileIdentity.mjs';
import { ProfileMembership } from '../components/ProfileMembership';
import React from 'react';
import { X, Mail, Phone, Calendar, DollarSign, ShoppingBag, Package, Layers, TrendingUp, MapPin, User, Brain, Link2, ExternalLink } from 'lucide-react';
import { EnrichedProfile, SocialActivity } from '../types';
import { PLATFORM_ICONS, PLATFORM_COLORS, SOCIAL_PLATFORM_META, getSocialUrl } from '../utils';
import { EmailActivitySection } from '../components/EmailActivitySection';
import { ProfileEmailConsent, type ConsentStatus } from '../components/ProfileEmailConsent';

interface ProfileDetailDrawerProps {
  profile: EnrichedProfile | null;
  branchSlug?: string;
  consentStatus: ConsentStatus | null;
  onClose: () => void;
  socialSignals?: SocialActivity[];
}

export const ProfileDetailDrawer: React.FC<ProfileDetailDrawerProps> = ({ profile, branchSlug, consentStatus, onClose, socialSignals }) => {
  if (!profile) return null;

  // Check for social handles in metadata (convention: metadata.social_handles)
  const socialHandles: Record<string, string> = profile.metadata?.social_handles || {};
  const handleEntries = Object.entries(socialHandles).filter(([_, handle]) => handle);

  // Count signals from this profile's social usernames
  const signalCountByHandle = (platform: string, username: string): number => {
    if (!socialSignals) return 0;
    return socialSignals.filter(s => s.platform === platform && s.username === username).length;
  };

  const totalLinkedSignals = handleEntries.reduce((sum, [platform, username]) => sum + signalCountByHandle(platform, username), 0);

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 z-40"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="fixed right-0 top-0 h-full w-full max-w-lg bg-white  z-50 overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-gray-900">
              {profileDisplayName(profile)}
            </h2>
            <p className="text-sm text-gray-500">{profile.email}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close profile"
            className="p-2 hover:bg-gray-100 rounded-sm transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Source Badge */}
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-emerald-100 text-emerald-700 text-sm font-medium rounded-full">
              {profile._spoke_name}
            </span>
            {profile.order_stats && profile.order_stats.ltv >= 50 && (
              <span className="px-3 py-1 bg-amber-100 text-amber-700 text-sm font-medium rounded-full">
                VIP Customer
              </span>
            )}
          </div>

          {/* Contact Info */}
          <div className="bg-gray-50 rounded-sm p-4 space-y-3">
            <h3 className="text-sm font-semibold text-gray-700">Contact</h3>
            <div className="space-y-2">
              <div className="flex items-center gap-3 text-sm">
                <Mail className="w-4 h-4 text-gray-400" />
                <span className="text-gray-900">{profile.email}</span>
              </div>
              {consentStatus && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                  Email consent <ProfileEmailConsent status={consentStatus} />
                </div>
              )}
              {profile.phone && (
                <div className="flex items-center gap-3 text-sm">
                  <Phone className="w-4 h-4 text-gray-400" />
                  <span className="text-gray-900">{profile.phone}</span>
                </div>
              )}
              {profile.created_at && (
                <div className="flex items-center gap-3 text-sm">
                  <Calendar className="w-4 h-4 text-gray-400" />
                  <span className="text-gray-600">Customer since {new Date(profile.created_at).toLocaleDateString()}</span>
                </div>
              )}
            </div>
          </div>

          <section className="bg-gray-50 rounded-sm p-4 space-y-3" aria-label="Signup and subscriptions">
            <h3 className="text-sm font-semibold text-gray-700">Signup & subscriptions</h3>
            <ProfileMembership profile={profile} history />
            <p className="text-xs text-slate-500">Period ends may renew; these dates do not confirm cancellation.</p>
          </section>

          {/* Email Activity — per-contact engagement timeline (Hub email_events, keyed by email) */}
          <EmailActivitySection email={profile.email} branchSlug={branchSlug} />

          {/* Social Presence */}
          {handleEntries.length > 0 && (
            <div className="bg-gray-50 rounded-sm p-4 space-y-3">
              <h3 className="text-sm font-semibold text-gray-700   flex items-center gap-2">
                <Link2 className="w-4 h-4 text-purple-600" />
                Social Presence
              </h3>
              <div className="space-y-2">
                {handleEntries.map(([platform, handle]) => {
                  const Icon = PLATFORM_ICONS[platform] || Link2;
                  const colorClass = PLATFORM_COLORS[platform] || 'text-gray-500';
                  const profileUrl = getSocialUrl({ platform, handle });
                  const signalCount = signalCountByHandle(platform, handle);

                  return (
                    <div key={platform} className="flex items-center justify-between bg-white rounded-sm px-3 py-2.5 border border-gray-100">
                      <div className="flex items-center gap-3">
                        <Icon className={`w-4 h-4 ${colorClass}`} />
                        <span className="text-sm font-medium text-gray-900">@{handle}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {signalCount > 0 && (
                          <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded">
                            {signalCount} signal{signalCount !== 1 ? 's' : ''}
                          </span>
                        )}
                        <a
                          href={profileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-gray-400 hover:text-gray-600 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
              {totalLinkedSignals > 0 && (
                <p className="text-xs text-gray-500">
                  Linked from {totalLinkedSignals} social signal{totalLinkedSignals !== 1 ? 's' : ''}
                </p>
              )}
            </div>
          )}

          {/* Address Info */}
          {(profile.billing_address?.city || profile.shipping_address?.city) && (
            <div className="bg-gray-50 rounded-sm p-4 space-y-3">
              <h3 className="text-sm font-semibold text-gray-700">Location</h3>
              <div className="space-y-3">
                {profile.billing_address && (profile.billing_address.city || profile.billing_address.state) && (
                  <div className="flex items-start gap-3 text-sm">
                    <MapPin className="w-4 h-4 text-gray-400 mt-0.5" />
                    <div>
                      <p className="text-xs text-gray-500 uppercase">Billing</p>
                      <p className="text-gray-900">
                        {[
                          profile.billing_address.address,
                          profile.billing_address.city,
                          profile.billing_address.state,
                          profile.billing_address.zip
                        ].filter(Boolean).join(', ')}
                      </p>
                    </div>
                  </div>
                )}
                {profile.shipping_address && (profile.shipping_address.city || profile.shipping_address.state) && (
                  <div className="flex items-start gap-3 text-sm">
                    <MapPin className="w-4 h-4 text-blue-400 mt-0.5" />
                    <div>
                      <p className="text-xs text-gray-500 uppercase">Shipping</p>
                      <p className="text-gray-900">
                        {[
                          profile.shipping_address.address,
                          profile.shipping_address.city,
                          profile.shipping_address.state,
                          profile.shipping_address.zip
                        ].filter(Boolean).join(', ')}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Demographics */}
          {profile._predicted_demographics && (
            <div className="bg-gray-50 rounded-sm p-4 space-y-3">
              <h3 className="text-sm font-semibold text-gray-700">
                Predicted Demographics
              </h3>
              <div className="grid grid-cols-2 gap-4">
                {/* Gender */}
                <div className="flex items-start gap-2">
                  <User className="w-4 h-4 text-gray-400 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-gray-900 capitalize">
                      {profile._predicted_demographics.gender.gender}
                    </p>
                    <p className="text-xs text-gray-500">
                      {profile._predicted_demographics.gender.confidence} confidence
                      {profile._predicted_demographics.gender.origin && (
                        <span className="text-gray-400"> • {profile._predicted_demographics.gender.origin}</span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Age */}
                <div className="flex items-start gap-2">
                  <Brain className="w-4 h-4 text-gray-400 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-gray-900">
                      {profile._predicted_demographics.age.age_range === 'unknown'
                        ? 'Unknown'
                        : `${profile._predicted_demographics.age.age_range} years`}
                    </p>
                    <p className="text-xs text-gray-500">
                      {profile._predicted_demographics.age.confidence} confidence
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Order Stats */}
          {profile.order_stats && profile.order_stats.order_count > 0 ? (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-emerald-50 rounded-sm p-4">
                  <div className="flex items-center gap-2 text-emerald-600 mb-1">
                    <DollarSign className="w-4 h-4" />
                    <span className="text-xs font-semibold uppercase">Lifetime Value</span>
                  </div>
                  <p className="text-2xl font-bold text-emerald-700">
                    ${profile.order_stats.ltv.toFixed(2)}
                  </p>
                </div>

                <div className="bg-blue-50 rounded-sm p-4">
                  <div className="flex items-center gap-2 text-blue-600 mb-1">
                    <ShoppingBag className="w-4 h-4" />
                    <span className="text-xs font-semibold uppercase">Orders</span>
                  </div>
                  <p className="text-2xl font-bold text-blue-700">
                    {profile.order_stats.order_count}
                  </p>
                </div>

                <div className="bg-gray-50 rounded-sm p-4">
                  <div className="flex items-center gap-2 text-gray-600 mb-1">
                    <TrendingUp className="w-4 h-4" />
                    <span className="text-xs font-semibold uppercase">Avg Order</span>
                  </div>
                  <p className="text-2xl font-bold text-gray-700">
                    ${profile.order_stats.avg_order_value.toFixed(2)}
                  </p>
                </div>

                <div className="bg-gray-50 rounded-sm p-4">
                  <div className="flex items-center gap-2 text-gray-600 mb-1">
                    <Calendar className="w-4 h-4" />
                    <span className="text-xs font-semibold uppercase">Last Order</span>
                  </div>
                  <p className="text-lg font-bold text-gray-700">
                    {profile.order_stats.last_purchase_at
                      ? new Date(profile.order_stats.last_purchase_at).toLocaleDateString()
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Products Purchased */}
              {profile.order_stats.products_purchased && profile.order_stats.products_purchased.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-gray-700   mb-3 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-purple-600" />
                    Products Purchased ({profile.order_stats.products_purchased.length})
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {profile.order_stats.products_purchased.map((product, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between bg-white border border-gray-100 rounded-sm px-4 py-3"
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-900 truncate">
                            {product.product_name}
                          </p>
                          <p className="text-xs text-gray-500">
                            Qty: {product.total_quantity}
                            {product.last_purchased_at && (
                              <> • Last: {new Date(product.last_purchased_at).toLocaleDateString()}</>
                            )}
                          </p>
                        </div>
                        <div className="text-right ml-4">
                          <p className="text-sm font-semibold text-gray-900">
                            ${product.total_spent.toFixed(2)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="bg-gray-50 rounded-sm p-6 text-center">
              <Package className="w-8 h-8 text-gray-300 mx-auto mb-2" />
              <p className="text-gray-500">No purchase history</p>
            </div>
          )}

          {/* Marketing Actions */}
          <div className="border-t border-gray-100 pt-6">
            <h3 className="text-sm font-semibold text-gray-700   mb-3">
              Quick Actions
            </h3>
            <div className="flex flex-wrap gap-2">
              <button className="px-4 py-2 bg-emerald-600 text-white text-sm font-medium rounded-sm hover:bg-emerald-700 transition-colors">
                Send Email
              </button>
              <button className="px-4 py-2 bg-white border border-gray-200 text-gray-700 text-sm font-medium rounded-sm hover:bg-gray-50 transition-colors">
                Add to Segment
              </button>
              <button className="px-4 py-2 bg-white border border-gray-200 text-gray-700 text-sm font-medium rounded-sm hover:bg-gray-50 transition-colors">
                View Orders
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
