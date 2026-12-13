import Image from "next/image";
import { Reveal } from "@/components/Reveal";
import { ChartBackground } from "@/components/ChartBackground";
import { CheckoutButton } from "@/components/CheckoutButton";
import { formatPrice } from "@/lib/pricing";

const BENEFITS = [
  "Grupo VIP: zonas de oro y Nasdaq, análisis de la comunidad, flujo de Asia, acciones y opciones.",
  "Creando Campeones: formación desde cero hasta avanzado, con clases actualizadas todas las semanas.",
  "Reuniones separadas para principiantes, estrategia y psicología; fechas anunciadas a principios de cada mes.",
];

export default async function HomePage() {
  const price = await formatPrice(process.env.STRIPE_PRICE_ID);

  return (
    <div>
      <Hero />
      <OfferSection price={price} />
    </div>
  );
}

function Hero() {
  return (
    <section className="relative isolate">
      <ChartBackground />

      <div className="relative z-10 mx-auto grid max-w-7xl gap-10 px-6 pb-16 pt-16 sm:gap-12 sm:pt-24 lg:grid-cols-2 lg:items-center lg:gap-16 lg:px-10 lg:pb-24 lg:pt-28">
        <div className="text-left">
          <Reveal delay={80}>
            <span className="inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-widest text-gold-light">
              Membresía mensual · Grupo VIP + Creando Campeones
            </span>
          </Reveal>

          <Reveal delay={140}>
            <h1 className="mt-6 max-w-xl text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl">
              Esto es para los que de verdad quieren aprender
            </h1>
          </Reveal>

          <Reveal delay={200}>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/75">
              Aquí no damos señales ni trades para copiar. Compartimos análisis y formación para ayudarte a construir
              criterio propio, desde las zonas del mercado hasta el aprendizaje paso a paso.
            </p>
          </Reveal>

          <Reveal delay={260}>
            <div className="mt-8">
              <p className="mb-3 text-sm text-white/60">Dos grupos por solo $36 al mes.</p>
              <CheckoutButton
                className="inline-flex items-center justify-center rounded-full bg-gold px-8 py-3.5 font-semibold text-black transition hover:bg-gold-light"
                menuInFlow
              >
                Suscribirme
              </CheckoutButton>
            </div>
          </Reveal>
        </div>

        <Reveal delay={160}>
          <div className="rounded-3xl border border-white/10 bg-black/55 p-5 shadow-2xl shadow-black/30 backdrop-blur-sm sm:p-7">
            <div className="flex items-center gap-4 sm:gap-5">
              <Image
                src="/brand/yasper-isotipo.png"
                alt="Yasper Escuela"
                width={320}
                height={276}
                className="h-auto w-28 shrink-0 rounded-2xl bg-white object-contain shadow-lg shadow-black/20 sm:w-36"
              />
              <div>
                <h2 className="text-xl font-semibold text-gold-light sm:text-2xl">Entras a dos grupos</h2>
                <p className="mt-2 text-sm leading-relaxed text-white/60">
                  Análisis de mercado y formación para construir tu propio criterio.
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <article className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">Grupo VIP</p>
                <p className="mt-3 text-sm leading-relaxed text-white/75 sm:text-base">
                  Antes de la apertura de Nueva York —o cuando se ve algo claro— compartimos las zonas donde mejor se
                  ve reaccionar el precio cada día, tanto en oro como en Nasdaq. Se suman los análisis de la comunidad,
                  incluidas las personas que operan en Asia y mantienen el flujo activo todo el día. Si voy a comprar
                  una acción o veo algo bueno en opciones, también lo comparto aquí.
                </p>
              </article>

              <article className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">Creando Campeones</p>
                <p className="mt-3 text-sm leading-relaxed text-white/75 sm:text-base">
                  Formación desde cero hasta avanzado, con mis clases actualizadas todas las semanas.
                </p>
                <p className="mt-3 text-sm leading-relaxed text-white/75 sm:text-base">
                  También tendremos reuniones separadas por enfoque —solo para principiantes, solo de estrategia y
                  solo de psicología— con las fechas anunciadas a principios de cada mes.
                </p>
              </article>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function OfferSection({ price }: { price: string | null }) {
  return (
    <section className="mx-auto max-w-3xl px-6 py-20">
      <Reveal>
        <div className="rounded-3xl border border-panel-border bg-panel p-8 sm:p-12">
          <div className="text-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-gold/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-widest text-gold">
              🔁 Membresía mensual
            </span>
            <h2 className="mt-5 text-3xl font-bold text-gold-light sm:text-4xl">Dos grupos, una membresía</h2>
            <p className="mt-3 text-foreground/70">
              Unimos el Grupo VIP con Creando Campeones para que aprendas y desarrolles criterio paso a paso.
            </p>
          </div>

          <ul className="mt-10 divide-y divide-panel-border">
            {BENEFITS.map((benefit, i) => (
              <li key={benefit} className="flex items-center gap-4 py-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold/50 text-sm font-semibold text-gold">
                  {i + 1}
                </span>
                <span className="text-foreground/85">{benefit}</span>
              </li>
            ))}
          </ul>

          <div className="mt-10 text-center">
            <p className="text-3xl font-bold text-gold-light">{price ?? "Ver precio al pagar"}</p>
            <p className="mt-1 text-xs text-foreground/50">Todo por $36 al mes · suscripción recurrente</p>
            <div className="mt-6 flex justify-center">
              <CheckoutButton menuAlign="center" menuInFlow>Suscribirme</CheckoutButton>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
