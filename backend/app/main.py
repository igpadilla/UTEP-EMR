from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .auth import get_current_user
from .config import settings
from .routers.diagnostics import router as diagnostics_router
from .routers.medications import router as medications_router

app = FastAPI()
app.include_router(medications_router)
app.include_router(diagnostics_router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.allowed_origins.split(",")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def health():
    return {"status": "ok"}


@app.get("/api/protected")
def protected(user: dict = Depends(get_current_user)):
    return {"user_id": user["sub"]}
