import { useEffect, useState } from "react";
import "./simulation.css";

// Role colors live in simulation.css (.sim-role--<role>).
export const ROLE_INFO = {
    med: { label: "Provider", img: "/sim-icons/med.png", desc: "You will evaluate and treat a patient." },
    front_desk: { label: "Front Desk", img: "/sim-icons/front-desk.png", desc: "You will check in and discharge patients." },
    patient_actor: { label: "Patient", img: "/sim-icons/patient.png", desc: "You will play a patient." },
    observer: { label: "Patient", img: "/sim-icons/patient.png", desc: "You will play a patient." },
};

export default function RoleReveal({ role, onDone }) {
    const [phase, setPhase] = useState("intro");
    const roleInfo = ROLE_INFO[role] ?? { label: role, img: "", desc: "" };

    useEffect(() => {
        const t1 = setTimeout(() => setPhase("reveal"), 1000);
        return () => clearTimeout(t1);
    }, []);

    return (
        <div className={`sim-reveal sim-role--${role}`}>
            {phase === "intro" && <p className="sim-reveal-intro">Get ready…</p>}

            {phase === "reveal" && (
                <div className="sim-reveal-card">
                    <div className="sim-reveal-icon">
                        {roleInfo.img && <img src={roleInfo.img} alt={roleInfo.label} />}
                    </div>
                    <p className="sim-reveal-eyebrow">Your new role</p>
                    <h1>{roleInfo.label}</h1>
                    <p className="sim-reveal-desc">{roleInfo.desc}</p>
                    <button type="button" onClick={onDone}>Start Simulation</button>
                </div>
            )}
        </div>
    );
}
