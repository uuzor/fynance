import Image from 'next/image'

export function HeroStage() {
  return (
    <div className="mx-auto w-full max-w-[1360px] px-5 pt-6 sm:px-8 lg:pt-10">
      <div className="hero-stage relative">
        <div className="hero-stage-plane">
          <figure
            className="relative hidden overflow-hidden rounded-[20px] bg-graphite lg:block"
            style={{ boxShadow: '0 0 0 1px var(--line-strong)' }}
          >
            <Image
              src="/landing/chat-mobile.png"
              alt="A full-screen chat with Ray on a phone: his Ace Hardware receipt photo, his message, the parse card and the reply box."
              fill
              sizes="(min-width: 1024px) 260px, 0px"
              className="object-cover object-top"
            />
          </figure>

          <figure
            className="relative overflow-hidden rounded-[20px] bg-graphite"
            style={{ boxShadow: '0 0 0 1px var(--line-strong)' }}
          >
            <div className="relative aspect-[16/10]">
              <Image
                src="/landing/workbench.png"
                alt="The JobOS workbench: a $95.25 Ace Hardware receipt from Ray beside suggested job 1042 Johnson install, with $1,377.00 of money at risk listed on the left."
                fill
                sizes="(min-width: 1360px) 820px, (min-width: 1024px) 60vw, 100vw"
                className="object-cover object-left-top"
                priority
              />
            </div>
          </figure>

          <figure
            className="relative hidden overflow-hidden rounded-[20px] bg-graphite lg:block"
            style={{ boxShadow: '0 0 0 1px var(--line-strong)' }}
          >
            <Image
              src="/landing/owner-mobile.png"
              alt="Owner view on a phone: three jobs need attention, with job 1042 showing sold, spent and unknown money and a flag for the office button."
              fill
              sizes="(min-width: 1024px) 260px, 0px"
              className="object-cover object-top"
            />
          </figure>
        </div>

        <div className="hero-stage-fade" aria-hidden />
        <div className="hero-stage-edges" aria-hidden />
      </div>
    </div>
  )
}
