import { motion } from 'framer-motion';
import { Check, X, Sparkles } from 'lucide-react';
import Btn from '../common/Btn';

export default function PricingCard({ plan, annual, index = 0 }) {
  // Annual billing shows the real yearly charge, with the monthly equivalent underneath.
  const price = annual ? plan.yearlyPrice : plan.monthlyPrice;
  const isFree = plan.monthlyPrice === 0;
  const isEnterprise = plan.tier >= 30;
  const hasBadge = !!plan.badge;

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.5, delay: index * 0.1, ease: [0.25, 0.46, 0.45, 0.94] }}
      whileHover={{ y: -6 }}
      className={`relative rounded-3xl flex flex-col overflow-hidden transition-shadow duration-300 ${
        hasBadge
          ? 'bg-gradient-to-b from-primary-50 via-white to-white ring-2 ring-primary-500 shadow-2xl shadow-primary-500/20 z-10'
          : 'bg-gradient-to-b from-neutral-50 via-white to-white border border-neutral-200/80 shadow-sm hover:shadow-xl hover:shadow-primary-100/60 hover:border-primary-200'
      }`}
    >
      {/* Accent bar */}
      <div
        className={`h-1.5 w-full ${
          hasBadge
            ? 'bg-gradient-to-r from-primary-500 via-secondary-400 to-primary-600'
            : 'bg-gradient-to-r from-primary-200 via-primary-300 to-primary-200'
        }`}
      />

      {/* Badge (dynamic — set by platform admin) */}
      {hasBadge && (
        <div className="absolute top-4 right-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-gradient-to-r from-amber-400 to-yellow-400 text-yellow-900 text-[11px] font-bold rounded-full uppercase tracking-wide shadow-md shadow-amber-400/30">
            <Sparkles className="w-3 h-3" />
            {plan.badge}
          </span>
        </div>
      )}

      {/* Card content */}
      <div className="p-7 lg:p-8 flex flex-col flex-1">
        {/* Plan name & description */}
        <div className="mb-6">
          <h3 className="text-lg font-bold font-display mb-1.5 text-neutral-900">{plan.name}</h3>
          <p className="text-sm leading-relaxed text-neutral-900/55">{plan.description}</p>
        </div>

        {/* Price */}
        <div className="mb-6">
          {isFree ? (
            <div>
              <span className="text-5xl font-extrabold font-display text-neutral-900">Free</span>
              <p className="text-sm mt-1 text-neutral-900/50">No credit card required</p>
            </div>
          ) : (
            <div>
              <div className="flex items-baseline gap-1">
                <span className="text-xl font-semibold text-primary-600">₹</span>
                <motion.span
                  key={price}
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                  className="text-5xl font-extrabold font-display tabular-nums text-neutral-900"
                >
                  {price?.toLocaleString('en-IN')}
                </motion.span>
              </div>
              <p className="text-sm mt-1 text-neutral-900/50">
                {annual
                  ? `per year (about ₹${plan.annualPrice?.toLocaleString('en-IN')} a month)`
                  : 'per month'}
                {isEnterprise ? ' — contact for custom pricing' : ''}
              </p>
            </div>
          )}
        </div>

        {/* Trial info */}
        {plan.trial?.enabled && !isFree && (
          <div className="mb-5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-100">
              <Check className="w-3 h-3" />
              {plan.trial.durationDays}-day free trial included
            </span>
          </div>
        )}

        {/* CTA */}
        <Btn to={plan.ctaTo} variant="primary" size="md" className="w-full mb-7">
          {plan.cta}
        </Btn>

        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-900/40 mb-3">
          What&apos;s included
        </p>

        {/* Included features (highlights from API) */}
        <div className="flex-1 space-y-1.5">
          {plan.highlights.map((feature) => (
            <div key={feature} className="flex items-start gap-3 rounded-xl px-3 py-2 bg-primary-50/50">
              <div className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 bg-primary-100">
                <Check className="w-3 h-3 text-primary-700" />
              </div>
              <span className="text-sm leading-relaxed text-neutral-900/75">{feature}</span>
            </div>
          ))}

          {/* Excluded features (derived from disabled boolean features) */}
          {plan.excluded.map((feature) => (
            <div key={feature} className="flex items-start gap-3 px-3 py-2">
              <div className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 bg-neutral-100">
                <X className="w-3 h-3 text-neutral-900/30" />
              </div>
              <span className="text-sm leading-relaxed line-through text-neutral-900/35">{feature}</span>
            </div>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
