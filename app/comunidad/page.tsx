import Link from "next/link";

export default function CommunityPage() {
  return (
    <section className="mx-auto max-w-2xl px-6 py-20 text-center">
      <h1 className="text-3xl font-bold text-gold-light">Membresía mensual</h1>
      <p className="mt-4 text-foreground/70">
        La suscripción y el acceso a los grupos Curso y VIP se gestionan desde la página principal.
      </p>
      <Link
        href="/"
        className="mt-8 inline-flex rounded-full bg-gold px-6 py-3 font-semibold text-black transition hover:bg-gold-light"
      >
        Ver membresía
      </Link>
    </section>
  );
}
