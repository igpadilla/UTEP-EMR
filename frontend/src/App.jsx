import { useEffect, useRef, useState } from "react";
import Login from "./pages/Login.jsx";
import AboutUs from "./pages/AboutUs.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Rooms from "./pages/Rooms.jsx";
import Header from "./components/Header.jsx";
import Navbar from "./components/Navbar.jsx";
import PatientManager from "./pages/PatientManager.jsx";
import PatientLookup from "./pages/PatientLookup.jsx";
import StudentPatientDetail from "./pages/StudentPatientDetail.jsx";
import Appointments from "./pages/Appointments.jsx";
import StudentManagement from "./pages/StudentManagement.jsx";
import StaffManagement from "./pages/StaffManagement.jsx";
import CreateAccount from "./pages/CreateAccount.jsx";
import CreateStudents from "./pages/CreateStudents.jsx";
import InstructorCases from "./pages/InstructorCases.jsx";
import TemplateBuilder from "./pages/TemplateBuilder.jsx";
import CaseAssign from "./pages/CaseAssign.jsx";
import StudentCases from "./pages/StudentCases.jsx";
import StudentCourses from "./pages/StudentCourses.jsx";
import StudentCourseDetail from "./pages/StudentCourseDetail.jsx";
import CourseForm from "./pages/CourseForm.jsx";
import CourseDetail from "./pages/CourseDetail.jsx";
import PatientChart from "./pages/PatientChart.jsx";
import PatientPortal from "./pages/PatientPortal.jsx";
import ChangePassword from "./pages/ChangePassword.jsx";
import IdleWarning from "./components/IdleWarning.jsx";
import SimulationList from "./pages/SimulationList.jsx";
import SimulationBuilder from "./pages/SimulationBuilder.jsx";
import SimulationMonitor from "./pages/SimulationMonitor.jsx";
import SimulationLobby from "./pages/SimulationLobby.jsx";
import SimulationLobbyManager from "./pages/SimulationLobbyManager.jsx";
import SimulationLobbyWaiting from "./pages/SimulationLobbyWaiting.jsx";
import FrontDeskSimBoard from "./pages/FrontDeskSimBoard.jsx";
import MedSimBoard from "./pages/MedSimBoard.jsx";
import SimulationPatientView from "./pages/SimulationPatientView.jsx";
import PatientActorSim from "./pages/PatientActorSim.jsx";
import AuditLog from "./pages/AuditLog.jsx";
import { adminAccounts, instructorAccounts } from "./services/staffAccounts.js";
import { stopSimulation } from "./services/simulationService.js";

import {
    getSession,
    logout,
    onAuthStateChange
} from "./services/auth.js";

import { getCurrentUserWithProfile } from "./services/profile.js";
import { hasPermission } from "./services/permissionService.js";
import { getLivePatientAccess, NO_LIVE_PATIENT_ACCESS, FULL_LIVE_PATIENT_ACCESS } from "./services/clinicalRoleService.js";

const staffRoutes = {
    admin: { accounts: adminAccounts, managementPage: "adminManagement", createPage: "createAdmin" },
    instructor: { accounts: instructorAccounts, managementPage: "instructorManagement", createPage: "createInstructor" },
};

export default function App() {



    const [session, setSession] = useState(null);
    
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [accountWarning, setAccountWarning] = useState("");
    const [showIdleWarning, setShowIdleWarning] = useState(false);
    const [liveAccess, setLiveAccess] = useState(NO_LIVE_PATIENT_ACCESS);
    const [canReadRooms, setCanReadRooms] = useState(false);
    const [nav, setNav] = useState({ page: "dashboard", id: null });
    const [showAbout, setShowAbout] = useState(() => window.location.hash === "#/about");
    const accountRequest = useRef(0);
    const stayIdleRef = useRef(() => {});
    const signedInUserId = useRef(null);
    const loadedAccountId = useRef(null);

    useEffect(() => {
        const updatePage = () => setShowAbout(window.location.hash === "#/about");
        window.addEventListener("hashchange", updatePage);
        return () => window.removeEventListener("hashchange", updatePage);
    }, []);

    function navigate(page, id = null, extra = {}) {
        if (window.location.hash === "#/about") {
            window.location.hash = "";
            setShowAbout(false);
        }
        setNav({ page, id, ...extra });
    }

    useEffect(() => {
        let signedIn = false;
        let disposed = false;
        let authTimer;
        async function initializeAuth() {
            try {
                const currentSession = await getSession();
                if (disposed) return;
                signedIn = Boolean(currentSession);
                setSession(currentSession);
                if (currentSession) await loadUser();
            } catch (error) {
                console.error(error);
                setError("Unable to initialize authentication.");
            } finally {
                if (!disposed) setLoading(false);
            }
        }

        initializeAuth();

        const { data: { subscription } } = onAuthStateChange((_event, newSession) => {
            signedIn = Boolean(newSession);
            accountRequest.current++;
            //     A different account (or none) must not keep the last user's page open
            if ((newSession?.user.id ?? null) !== signedInUserId.current) {
                loadedAccountId.current = null;
                signedInUserId.current = newSession?.user.id ?? null;
                setNav({ page: "dashboard", id: null });
                setLiveAccess(NO_LIVE_PATIENT_ACCESS);
                setCanReadRooms(false);
            }
            setSession(newSession);
            clearTimeout(authTimer);
            if (newSession) {
                setUser((current) => current?.id === newSession.user.id ? current : null);
                // HERE supabase auth callbacks must finish before making another auth request.
                authTimer = setTimeout(() => { if (!disposed) loadUser({ background: true }); }, 0);
            } else {
                setUser(null);
                setAccountWarning("");
            }
        });

        function recheckAccount() {
            if (signedIn && document.visibilityState === "visible") loadUser({ background: true });
        }
        const interval = setInterval(recheckAccount, 60_000);
        window.addEventListener("focus", recheckAccount);
        document.addEventListener("visibilitychange", recheckAccount);
        return () => {
            disposed = true;
            accountRequest.current++;
            clearTimeout(authTimer);
            clearInterval(interval);
            window.removeEventListener("focus", recheckAccount);
            document.removeEventListener("visibilitychange", recheckAccount);
            subscription.unsubscribe();
        };
    }, []);

    useEffect(() => {
        if (!session) return;

        const IDLE_LIMIT_MS = 30 * 60 * 1000;
        const WARNING_MS = 2 * 60 * 1000;
        const CHECK_MS = 1000;
        const WRITE_MS = 5000;
        const ACTIVITY_KEY = "emr:lastActivity";

        let ownActivity = Date.now();
        let lastWrite = 0;
        let warningShown = false;

        function readActivity() {
            try {
                const stored = Number(localStorage.getItem(ACTIVITY_KEY));
                if (stored > 0) return stored;
            } catch {}
            return ownActivity;
        }

        function markActive() {
            const now = Date.now();
            ownActivity = now;
            lastWrite = now;
            warningShown = false;
            setShowIdleWarning(false);
            try {
                localStorage.setItem(ACTIVITY_KEY, String(now));
            } catch {}
        }

        function handleActivity() {
            if (warningShown) return;
            if (Date.now() - lastWrite < WRITE_MS) return;
            markActive();
        }

        function checkIdle() {
            const idleFor = Date.now() - readActivity();
            if (idleFor >= IDLE_LIMIT_MS) {
                setShowIdleWarning(false);
                logout().catch(() => {});
            } else if (idleFor >= IDLE_LIMIT_MS - WARNING_MS) {
                warningShown = true;
                setShowIdleWarning(true);
            } else if (warningShown) {
                warningShown = false;
                setShowIdleWarning(false);
            }
        }

        stayIdleRef.current = markActive;
        markActive();

        const events = ["mousemove", "keydown", "click", "touchstart"];
        events.forEach((e) => window.addEventListener(e, handleActivity));
        const checkTimer = setInterval(checkIdle, CHECK_MS);

        return () => {
            clearInterval(checkTimer);
            stayIdleRef.current = () => {};
            events.forEach((e) => window.removeEventListener(e, handleActivity));
        };
    }, [session]);

    async function loadUser({ background = false } = {}) {
        const request = ++accountRequest.current;
        try {
            const currentUser = await getCurrentUserWithProfile();
            if (request !== accountRequest.current) return;
            if (!currentUser || !currentUser.profile.active) {
                setUser(null);
                setSession(null);
                setAccountWarning("");
                setError(currentUser ? "Your account is inactive." : "Your session ended. Please sign in again.");
                await logout().catch((error) => console.error(error));
                return;
            }
            // Students on clinical courses work only on their cases; front desk and biller keep Patient Lookup.
            const livePatients = currentUser.profile.account_type === "patient" ? NO_LIVE_PATIENT_ACCESS : currentUser.profile.account_type === "student"
                ? await getLivePatientAccess().catch(() => NO_LIVE_PATIENT_ACCESS)
                : FULL_LIVE_PATIENT_ACCESS;
            const roomsAllowed = await hasPermission("room.read").catch((error) => {
                console.error("Unable to check Rooms permission:", error);
                return false;
            });

            if (request !== accountRequest.current) return;

            setLiveAccess(livePatients);
            setCanReadRooms(roomsAllowed);
            setUser(currentUser);
            loadedAccountId.current = currentUser.id;
            setError("");
            setAccountWarning("");
        } catch (error) {
        
            if (request !== accountRequest.current) return;
            console.error(error);
            if (background && loadedAccountId.current && loadedAccountId.current === signedInUserId.current) {
                // Keep the open page — just show a dismissible warning
                setAccountWarning("Unable to check your account right now. We'll try again shortly.");
            } else {
                setUser(null);
                setError("Unable to load your account.");
            }
        }
    }

    if (showAbout && !session) return <AboutUs />;

    if (loading) return <p>Loading...</p>;

    if (!session) {
        return (
            <>
                {error && <p role="alert">{error}</p>}
                <Login />
            </>
        );
    }

    if (!user) return error ? (
        <div className="scaffold-card">
            <p role="alert">{error}</p>
            <button type="button" onClick={() => loadUser()}>Retry</button>
            <button type="button" onClick={() => logout().catch(() => setError("Unable to sign out. Please try again."))}>Sign out</button>
        </div>
    ) : <p>Loading account...</p>;

    if (user.profile.must_change_password) {
        return <ChangePassword onDone={() => loadUser()} />;
    }

    //     Patient logins go straight to their own view with no staff navigation
    if (user.profile.account_type === "patient") {
        if (showAbout) return <AboutUs signedIn />;
        return <PatientPortal key={user.id} user={user} accountWarning={accountWarning}
            idleWarning={showIdleWarning && <IdleWarning onStay={() => stayIdleRef.current?.()} />} />;
    }

    const isAdmin = user.profile.account_type === "admin";
    
    const isInstructor = user.profile.account_type === "instructor";
    
    const isStudent = user.profile.account_type === "student";
    
    const canManageStudents = isAdmin;
    // Only instructors create and manage cases and templates, then admins manage accounts
    const canManageCases = isInstructor;
    // Admins manage all courses and enrollments, so they keep the courses pages
    const canManageCourses = isAdmin || isInstructor;

    const navbarPage =
        showAbout || nav.page === "aboutUs" ? "aboutUs"
        : nav.page === "createPatient" ? "createPatient"
        : nav.page === "studentManagement" ? "students"
        : nav.page === "createStudents" ? "createStudents"
        : ["adminManagement", "instructorManagement", "createAdmin", "createInstructor"].includes(nav.page) ? nav.page
        : nav.page === "patientManager" ? "patients"
        : nav.page === "patientLookup" || nav.page === "studentPatientDetail" || nav.page === "patientChart" ? "patients"
        : nav.page === "appointments" ? "appointments"
        : nav.page === "instructorCases" || nav.page === "templateBuilder" || nav.page === "caseAssign" ? "courses"
        : nav.page === "courses" || nav.page === "courseDetail" ? "courses"
        : nav.page === "studentCases" ? "studentCases"
        : nav.page === "studentCourses" || nav.page === "studentCourseDetail" ? "myCourses"
        : nav.page === "simulationList" || nav.page === "simulationBuilder" || nav.page === "simulationMonitor" ? "courses"
        : nav.page === "simulationLobby" || nav.page === "simulationLobbyWaiting" || nav.page === "frontDeskSim" || nav.page === "medSim" || nav.page === "patientActorSim" ? "myCourses"
        : nav.page === "simulationLobbyManager" ? "courses"
        : nav.page === "auditLog" ? "auditLog"
        : nav.page === "rooms" ? "rooms"
        : "dashboard";

    function handleNavbarNavigate(page) {
        if (page === "students" && canManageStudents) {
        
            navigate("studentManagement");
        } else if (page === "createStudents" && canManageStudents) {
            navigate("createStudents");
        } 
         else if (page === "courses" && canManageCourses) {
            navigate("courses");
        
        } 
        else if (page === "myCourses") {
            navigate("studentCourses");
        } else if (page === "studentCases") {
            navigate("studentCases");
        } else if (page === "createPatient" && user.profile.active && (isAdmin || isInstructor)) {
            navigate("createPatient");
        } else if (page === "patients") {
            // Clinical students work on their own case copies; front desk and biller use Patient Lookup
            navigate(isAdmin || isInstructor ? "patientManager" : isStudent && !liveAccess.read ? "studentCourses" : "patientLookup");
        } 
        else if (page === "appointments") {
            navigate("appointments");
        } else if (page === "aboutUs") {
            navigate("aboutUs");
        } else if (page === "auditLog" && isAdmin) {
            navigate("auditLog");
        } else if (["adminManagement", "instructorManagement", "createAdmin", "createInstructor"].includes(page) && isAdmin) {
            navigate(page);
        } else if (page === "rooms" && canReadRooms) {
            navigate("rooms");
        } else {
            navigate("dashboard");
        }
    }

    // Live patient pages are for staff and non clinical roles, then all other students are sent to their courses
    const livePatientPage = ["patientLookup", "studentPatientDetail", "appointments"].includes(nav.page)
        || (nav.page === "patientChart" && !nav.caseId);
    const page = showAbout ? "aboutUs" : isStudent && !liveAccess.read && livePatientPage ? "studentCourses" : nav.page;

    let pageContent;
    switch (page) {
        case "aboutUs":
            pageContent = <AboutUs embedded />;
            break;
        case "createPatient":
            pageContent = user.profile.active && (isAdmin || isInstructor)
                ? <PatientChart key="new-patient" onNavigate={navigate} backTo="patientManager" canEditPatient
                    onPatientCreated={(patient) => navigate("patientChart", patient.id, { backTo: "patientManager" })} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "patientManager":
            pageContent = <PatientManager onNavigate={navigate} />;
            break;
        case "patientLookup":
            pageContent = <PatientLookup onNavigate={navigate} access={liveAccess} />;
            break;
            
        case "studentPatientDetail":
            pageContent = <StudentPatientDetail id={nav.id} onNavigate={navigate} access={liveAccess} />;
            break;
            
        case "patientChart":
            pageContent = <PatientChart key={nav.caseId ? `case-${nav.caseId}` : `patient-${nav.id}`}
                id={nav.id} caseId={nav.caseId} backTo={nav.backTo} backId={nav.backId ?? null} onNavigate={navigate}
                canEditPatient={user.profile.active && (isAdmin || isInstructor)}
                canManagePortal={isAdmin}
                onArchived={() => navigate("patientManager")}
                fromCourse={nav.fromCourse ?? null}
                simMode={nav.backTo === "medSim"} />;
            break;
            
        case "studentManagement":
            pageContent = canManageStudents
                ? <StudentManagement onNavigate={navigate} canManageAccounts={isAdmin} notice={nav.notice} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "createStudents":
            pageContent = canManageStudents
                ? <CreateStudents onNavigate={navigate} canManageAccounts={isAdmin} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "adminManagement":
        case "instructorManagement":
        case "createAdmin":
        case "createInstructor": {
            const accountType = page === "adminManagement" || page === "createAdmin" ? "admin" : "instructor";
            const { accounts, managementPage, createPage } = staffRoutes[accountType];
            if (!isAdmin) {
                pageContent = <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            } else if (page === createPage) {
                pageContent = <CreateAccount key={page} onNavigate={navigate} canManageAccounts accountType={accountType}
                    createAccount={accounts.create} managementPage={managementPage} />;
            } else {
                pageContent = <StaffManagement key={page} accountType={accountType} accounts={accounts} createPage={createPage}
                    onNavigate={navigate} notice={nav.notice} currentUserId={user.id} onSelfDeactivated={loadUser} />;
            }
            break;
        }
        case "appointments":
            pageContent = <Appointments onNavigate={navigate} access={liveAccess} />;
            break;
        case "instructorCases":
            pageContent = canManageCases
                ? <InstructorCases onNavigate={navigate} fromCourseId={nav.fromCourseId ?? null} fromCourseName={nav.fromCourseName ?? null} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "templateBuilder":
            pageContent = canManageCases
                ? <TemplateBuilder templateId={nav.id} patientId={nav.fromPatientId ?? null} fromCourseId={nav.fromCourseId ?? null} fromCourseName={nav.fromCourseName ?? null} onNavigate={navigate} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "caseAssign":
            pageContent = canManageCases
                ? <CaseAssign templateId={nav.id} fromCourseId={nav.fromCourseId ?? null} fromCourseName={nav.fromCourseName ?? null} onNavigate={navigate} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "studentCases":
            pageContent = <StudentCases onNavigate={navigate} openCaseId={nav.openCaseId ?? null} fromCourse={nav.fromCourse ?? null} />;
            break;
        case "studentCourses":
            pageContent = <StudentCourses onNavigate={navigate} />;
            break;
        case "studentCourseDetail":
            pageContent = nav.course
                ? <StudentCourseDetail course={nav.course} onNavigate={navigate} />
                : <StudentCourses onNavigate={navigate} />;
            break;
        case "courses":
            pageContent = canManageCourses
                ? <CourseForm onNavigate={navigate} canManageStudents={canManageStudents} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "courseDetail":
            pageContent = canManageCourses
                ? <CourseDetail key={nav.id} courseId={nav.id} onNavigate={navigate} canManageStudents={canManageStudents} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "simulationList":
            pageContent = canManageCourses
                ? <SimulationList courseId={nav.courseId ?? nav.id} courseName={nav.courseName} onNavigate={navigate} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "simulationBuilder":
            pageContent = canManageCourses
                ? <SimulationBuilder simId={nav.id} courseId={nav.courseId} courseName={nav.courseName} onNavigate={navigate} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "simulationMonitor":
            pageContent = <SimulationMonitor simId={nav.id} courseId={nav.courseId} courseName={nav.courseName} onNavigate={navigate} canManage={canManageCourses} />;
            break;
        case "simulationLobby":
            pageContent = <SimulationLobby simId={nav.id} onNavigate={navigate} isStaff={isAdmin || isInstructor} />;
            break;
        case "simulationLobbyManager":
            pageContent = canManageCourses
                ? <SimulationLobbyManager simId={nav.id} courseId={nav.courseId} courseName={nav.courseName} onNavigate={navigate} />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "simulationLobbyWaiting":
            pageContent = <SimulationLobbyWaiting simId={nav.id} onNavigate={navigate} />;
            break;
        case "frontDeskSim":
            pageContent = <FrontDeskSimBoard simId={nav.id} onNavigate={navigate} />;
            break;
        case "medSim":
            pageContent = <MedSimBoard simId={nav.id} onNavigate={navigate} />;
            break;
        case "simulationPatient":
            pageContent = <SimulationPatientView encounterId={nav.id} simId={nav.simId} onNavigate={navigate} />;
            break;
        case "patientActorSim":
            pageContent = <PatientActorSim simId={nav.id} onNavigate={navigate} />;
            break;
        case "auditLog":
            pageContent = isAdmin ? <AuditLog /> : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "rooms":
            pageContent = canReadRooms
                ? <Rooms />
                : <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
            break;
        case "dashboard":
        default:
            pageContent = <Dashboard user={user} onNavigate={navigate} canUseLivePatients={liveAccess.read} />;
    }

    // Now, the template builder uses the whole screen for the case form and the patient chart.
    const isTemplateBuilder = page === "templateBuilder";
    const accountRole = user.profile.account_type ?? "instructor";

    if (isTemplateBuilder) {
        return (
            <div className="emr-app emr-app-fullscreen" data-role={accountRole}>
                {accountWarning && <p className="form-message" role="status">{accountWarning}</p>}
                {pageContent}
                {showIdleWarning && <IdleWarning onStay={() => stayIdleRef.current?.()} />}
            </div>
        );
    }

    return (
        <div className="min-h-screen flex bg-white text-slate-900 font-sans" data-role={accountRole}>
            <Navbar
                user={user}
                currentPage={navbarPage}
                onNavigate={handleNavbarNavigate}
                canUseLivePatients={liveAccess.read}
                canReadRooms={canReadRooms}
                canCreatePatient={user.profile.active && (isAdmin || isInstructor)}
                autoCollapse={page === "courseDetail" || page === "studentCourseDetail"}
            />
            <div className="flex-1 flex flex-col min-w-0 bg-white">
                <Header
                    user={user}
                    onNavigate={navigate}
                    canUseLivePatients={liveAccess.read}
                    hideSearch={page === "courses" || page === "studentCourses"}
                    courseId={
                        page === "courseDetail"
                            ? nav.id
                            : page === "studentCourseDetail"
                                ? (nav.course?.id ?? nav.id)
                                : null
                    }
                />
                {accountWarning && (
                    <div className="px-6 py-2 bg-amber-50/60 border-b border-amber-200 text-xs text-amber-900" role="status">
                        {accountWarning}
                    </div>
                )}
                <div className="flex-1">
                    {pageContent}
                </div>
                {showIdleWarning && <IdleWarning onStay={() => stayIdleRef.current?.()} />}
                <footer className="border-t border-slate-100 px-8 py-3 flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>UTEP EMR</span>
                </footer>
            </div>
        </div>
        
    );
}
