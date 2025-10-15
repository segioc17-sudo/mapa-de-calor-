from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pandas as pd

# 🚀 Crear app FastAPI
app = FastAPI(title="API Mapa de Riesgo")

# 🔓 Permitir conexión desde cualquier origen (para el frontend React)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 📁 Ruta del archivo con los datos (ajusta si está en otro lugar)
DATA_PATH = "./data/events.json"

# 📊 Función para cargar los eventos desde el archivo JSON
def load_events():
    """Cargar los datos del JSON como DataFrame."""
    try:
        df = pd.read_json(DATA_PATH)
        df["datetime"] = pd.to_datetime(df["datetime"])
        return df
    except Exception as e:
        print("⚠️ Error cargando los datos:", e)
        return pd.DataFrame()

# ✅ Ruta raíz
@app.get("/")
def home():
    return {"mensaje": "✅ Backend funcionando correctamente"}

# 📡 Endpoint para obtener todos los eventos
@app.get("/api/events")
def get_events():
    df = load_events()
    return df.to_dict(orient="records")

# 🧠 Modelo de entrada para predicción
class RouteRequest(BaseModel):
    points: list  # lista de coordenadas [(lat, lng), ...]

# 🔮 Endpoint de predicción de riesgo
@app.post("/api/predict_route_risk")
def predict_route_risk(request: RouteRequest):
    """
    Predice el nivel de riesgo según la cantidad y ubicación de puntos de la ruta.
    (Versión básica: luego se puede mejorar con modelo real)
    """
    num_points = len(request.points)

    # 🔢 Ejemplo simple: más puntos = más riesgo
    risk_score = min(1.0, 0.1 * num_points)

    # 📊 Determinar nivel de riesgo
    level = "Alto" if risk_score > 0.6 else "Medio" if risk_score > 0.3 else "Bajo"

    # 🧾 Devolver resultado
    return {
        "nivel_riesgo": level,
        "puntuacion": round(risk_score, 2),
        "total_puntos": num_points
    }
