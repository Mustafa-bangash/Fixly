import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { ROUTES } from "../../utils/routes.js";
import { getMyProfile, updateMyProfile } from "../../api/profileApi.js";

const ISLAMABAD_AREAS = [
  "F-7",
  "F-10",
  "G-9",
  "G-11",
  "I-8",
  "E-11",
  "Bahria Enclave",
  "DHA Phase 2",
];
const RAWALPINDI_AREAS = [
  "Satellite Town",
  "Saddar",
  "Chaklala",
  "Bahria Town",
  "Gulraiz",
  "Commercial Market",
  "Westridge",
  "Adiala Road",
];

const SKILLS = [
  { key: "Plumbing", label: "Plumbing", icon: "🔧" },
  { key: "Electrician", label: "Electrician", icon: "⚡" },
  { key: "Carpenter", label: "Carpenter", icon: "🪚" },
  { key: "Painter", label: "Painter", icon: "🎨" },
  { key: "Sofa Cleaning", label: "Sofa Cleaning", icon: "🛋️" },
  { key: "Washroom Cleaning", label: "Washroom Cleaning", icon: "🚿" },
  { key: "Deep House Cleaning", label: "Deep House Cleaning", icon: "🧹" },
  { key: "Water Tank Cleaning", label: "Water Tank Cleaning", icon: "💧" },
];

export default function ProviderOnboardingPage() {
  const [city, setCity] = useState("Islamabad");
  const [selectedAreas, setSelectedAreas] = useState([]);
  const [selectedSkills, setSelectedSkills] = useState([]);
  const [profilePhoto, setProfilePhoto] = useState(null);
  const [cnicFront, setCnicFront] = useState(null);
  const [cnicBack, setCnicBack] = useState(null);
  const [expCert, setExpCert] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");
  useEffect(() => {
    let isMounted = true;

    const loadProviderProfile = async () => {
      try {
        const response = await getMyProfile();

        if (!isMounted) return;

        const providerProfile = response.profile?.providerProfile;

        if (!providerProfile) return;

        if (["Islamabad", "Rawalpindi"].includes(providerProfile.serviceCity)) {
          setCity(providerProfile.serviceCity);
        }

        if (Array.isArray(providerProfile.serviceAreas)) {
          setSelectedAreas(providerProfile.serviceAreas);
          if (Array.isArray(providerProfile.skills)) {
            setSelectedSkills(
              providerProfile.skills.map((skill) => skill.category.name),
            );
          }
        }
      } catch (error) {
        if (isMounted) {
          setSaveError(
            error.response?.data?.message ||
              "Unable to load your saved profile.",
          );
        }
      }
    };

    loadProviderProfile();

    return () => {
      isMounted = false;
    };
  }, []);

  const currentAreas =
    city === "Islamabad" ? ISLAMABAD_AREAS : RAWALPINDI_AREAS;

  const toggleArea = (area) => {
    setSelectedAreas((prev) =>
      prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area],
    );
  };

  const toggleSkill = (skill) => {
    setSelectedSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill],
    );
  };

  const handleCityChange = (newCity) => {
    setCity(newCity);
    setSelectedAreas([]);
  };
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (selectedAreas.length === 0) {
      setSaveError("Please select at least one service area.");
      return;
    }

    setIsSaving(true);
    setSaveError("");
    setSaveSuccess("");

    try {
      await updateMyProfile({
        serviceCity: city,
        serviceAreas: selectedAreas,
        skills: selectedSkills,
      });
      setSaveSuccess(
        "Your city and service areas have been saved successfully.",
      );
    } catch (error) {
      setSaveError(
        error.response?.data?.message ||
          "Failed to save your service areas. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (submitted) {
    return (
      <div className="space-y-8">
        <div className="rounded-xl border border-line bg-white p-10 shadow-2xs text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl">
            ✅
          </div>
          <h1 className="text-2xl font-bold text-navy">
            Submitted Successfully
          </h1>
          <p className="mt-3 text-muted max-w-md mx-auto">
            Verification details submitted. Fixly is reviewing your details. You
            will be notified once your account is approved.
          </p>
          <Link
            to={ROUTES.providerDashboard}
            className="mt-6 inline-block rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
          >
            Go to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-navy">
          Complete your verification
        </h1>
        <p className="mt-1.5 text-muted">
          Your account is ready. Add details below so Fixly can verify you. You
          cannot bid until approved.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Profile Photo */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">Profile Photo</h2>
          <div className="flex items-center gap-4">
            <div className="h-20 w-20 rounded-full border-2 border-line bg-page flex items-center justify-center overflow-hidden shrink-0">
              {profilePhoto ? (
                <img
                  src={URL.createObjectURL(profilePhoto)}
                  alt="Profile"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-3xl text-muted">👤</span>
              )}
            </div>
            <div>
              <label className="rounded-xl border border-line px-5 py-2.5 text-sm font-semibold text-navy hover:bg-navy-light transition-colors cursor-pointer">
                Upload Photo
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setProfilePhoto(e.target.files[0] || null)}
                />
              </label>
              <p className="mt-1.5 text-xs text-muted">JPG or PNG, max 5 MB</p>
            </div>
          </div>
        </div>

        {/* City Selection */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">City</h2>
          <div className="flex gap-3">
            {["Islamabad", "Rawalpindi"].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => handleCityChange(c)}
                className={`rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                  city === c
                    ? "bg-brand text-white"
                    : "border border-line text-navy hover:bg-navy-light"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Service Areas */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">Service Areas</h2>
          <p className="text-sm text-muted">
            Select the areas in {city} you can serve.
          </p>
          <div className="flex flex-wrap gap-2">
            {currentAreas.map((area) => (
              <label
                key={area}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  selectedAreas.includes(area)
                    ? "border-brand bg-brand-light text-brand"
                    : "border-line text-navy hover:bg-navy-light"
                }`}
              >
                <input
                  type="checkbox"
                  className="hidden"
                  checked={selectedAreas.includes(area)}
                  onChange={() => toggleArea(area)}
                />
                {area}
              </label>
            ))}
          </div>
        </div>

        {/* Skills */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">Skills</h2>
          <p className="text-sm text-muted">
            Select all services you can provide.
          </p>
          <div className="flex flex-wrap gap-2">
            {SKILLS.map(({ key, label, icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleSkill(key)}
                className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                  selectedSkills.includes(key)
                    ? "bg-brand text-white"
                    : "border border-line text-navy hover:bg-navy-light"
                }`}
              >
                <span>{icon}</span>
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* CNIC Upload */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">CNIC</h2>
          <p className="text-sm text-muted">
            Upload clear photos of your CNIC (front and back).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Front */}
            <div>
              <p className="mb-2 text-sm font-semibold text-ink">Front Side</p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page p-6 text-center hover:border-brand transition-colors">
                {cnicFront ? (
                  <p className="text-sm font-medium text-brand">
                    {cnicFront.name}
                  </p>
                ) : (
                  <>
                    <span className="text-2xl">🪪</span>
                    <p className="mt-2 text-sm text-muted">
                      Click to upload front
                    </p>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setCnicFront(e.target.files[0] || null)}
                />
              </label>
            </div>
            {/* Back */}
            <div>
              <p className="mb-2 text-sm font-semibold text-ink">Back Side</p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page p-6 text-center hover:border-brand transition-colors">
                {cnicBack ? (
                  <p className="text-sm font-medium text-brand">
                    {cnicBack.name}
                  </p>
                ) : (
                  <>
                    <span className="text-2xl">🪪</span>
                    <p className="mt-2 text-sm text-muted">
                      Click to upload back
                    </p>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setCnicBack(e.target.files[0] || null)}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Experience Certificate */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">
            Experience Certificate
          </h2>
          <p className="text-sm text-muted">
            Upload any certificate or document that proves your work experience
            (optional but recommended).
          </p>
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page p-6 text-center hover:border-brand transition-colors">
            {expCert ? (
              <p className="text-sm font-medium text-brand">{expCert.name}</p>
            ) : (
              <>
                <span className="text-2xl">📄</span>
                <p className="mt-2 text-sm text-muted">
                  Click to upload certificate
                </p>
                <p className="text-xs text-muted mt-1">PDF, JPG, or PNG</p>
              </>
            )}
            <input
              type="file"
              accept="image/*,.pdf"
              className="hidden"
              onChange={(e) => setExpCert(e.target.files[0] || null)}
            />
          </label>
        </div>

        {/* Submit */}
        <div className="flex justify-end">
          {saveError && <p className="text-red-500 text-sm">{saveError}</p>}

          {saveSuccess && (
            <p className="text-green-600 text-sm">{saveSuccess}</p>
          )}
          <button
            type="submit"
            className="rounded-xl bg-brand px-6 py-3 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
          >
            {isSaving ? "Saving..." : "Save Service Areas"}
          </button>
        </div>
      </form>
    </div>
  );
}
