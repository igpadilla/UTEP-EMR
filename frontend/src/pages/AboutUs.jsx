import { useEffect, useRef } from "react";
import groupPhoto from "../assets/utep-emr-team.png";
import "./AboutUs.css";

const team = [
    "Fernando Muñoz",
    "Isaac Padilla",
    "Karina Rivera",
    "Nestor Escobedo",
    "Gildardo Orea",
];

export default function AboutUs({ signedIn, embedded = false }) {
    const heading = useRef(null);
    useEffect(() => {
        const previousTitle = document.title;
        document.title = "About Us | UTEP EMR";
        heading.current?.focus();
        return () => { document.title = previousTitle; };
    }, []);

    return <div className={`about-page${embedded ? " about-embedded" : ""}`} data-role={embedded ? undefined : "instructor"}>
        {!embedded && <header className="about-header">
            <a className="about-brand" href="#" aria-label="UTEP EMR home">
                <span className="about-mark" aria-hidden="true">EMR</span>
                <span>UTEP Clinical Record System</span>
            </a>
            <a className="about-return" href="#">{signedIn ? "Back to app" : "Sign in"}</a>
        </header>}
        <main className="about-content">
            <section className="about-intro" aria-labelledby="about-heading">
                <h1 id="about-heading" ref={heading} tabIndex={-1}>About us</h1>
                <p>EMR is a website where professors can help students learn by using simulated patient cases. Students can review patient records, write clinical notes, and practice the steps of a patient visit. Professors can create cases and review their work.</p>
            </section>
            <section className="about-team" aria-labelledby="about-team-heading">
                <h2 id="about-team-heading">Our team</h2>
                <figure className="about-group-photo">
                    <img src={groupPhoto} width="2170" height="725" alt="The five members of the UTEP-EMR project team" />
                </figure>
                <ul className="about-team-list">
                    {team.map((name) => <li key={name}>{name}</li>)}
                </ul>
            </section>
        </main>
        {!embedded && <footer className="about-footer"><span>UTEP EMR</span></footer>}
    </div>;
}
