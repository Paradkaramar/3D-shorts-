from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.editor_routes import router as editor_router
from app.api.v1.routes import router as v1_router
from app.api.v1.studio_routes import router as studio_router
from app.api.v1.subtitle_routes import router as subtitle_router
from app.api.v1.voice_routes import router as voice_router
from app.core.config import get_settings
from app.services.job_queue import reconcile_all_jobs_on_startup


def create_app() -> FastAPI:
    reconcile_all_jobs_on_startup()
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="Studio3D AI Backend API",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", tags=["system"])
    def health_check() -> dict[str, str]:
        return {"status": "ok", "service": "studio3d-api", "version": "0.1.0"}

    app.include_router(v1_router)
    app.include_router(editor_router)
    app.include_router(studio_router)
    app.include_router(voice_router)
    app.include_router(subtitle_router)
    return app


app = create_app()
