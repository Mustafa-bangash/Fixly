import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { ROUTES } from "../../utils/routes.js";
import { getMyProfile, updateMyProfile } from "../../api/profileApi.js";
import {
  getTechnicianVerificationStatus,
  uploadTechnicianDocument,
} from "../../api/technicianDocumentApi.js";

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
  const [initialProfile, setInitialProfile] = useState(null);
  const [selectedAreas, setSelectedAreas] = useState([]);
  const [selectedSkills, setSelectedSkills] = useState([]);
  const [profilePhoto, setProfilePhoto] = useState(null);
  const [cnicFront, setCnicFront] = useState(null);
  const [cnicBack, setCnicBack] = useState(null);
  const [expCert, setExpCert] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [cnicFrontPreview, setCnicFrontPreview] = useState(null);
  const [cnicBackPreview, setCnicBackPreview] = useState(null);
  const [expCertPreview, setExpCertPreview] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");
  const [verification, setVerification] = useState({
    documents: [],
    interview: null,
  });
  const [verificationError, setVerificationError] = useState("");
  useEffect(() => {
    let isMounted = true;

    const loadProviderProfile = async () => {
      try {
        const response = await getMyProfile();

        if (!isMounted) return;

        const providerProfile = response.profile?.providerProfile;

        if (!providerProfile) return;

        const initialCity = ["Islamabad", "Rawalpindi"].includes(
          providerProfile.serviceCity,
        )
          ? providerProfile.serviceCity
          : "Islamabad";

        const initialAreas = Array.isArray(providerProfile.serviceAreas)
          ? providerProfile.serviceAreas
          : [];

        const initialSkills = Array.isArray(providerProfile.skills)
          ? providerProfile.skills.map((skill) => skill.category.name)
          : [];

        setCity(initialCity);
        setSelectedAreas(initialAreas);
        setSelectedSkills(initialSkills);

        setInitialProfile({
          city: initialCity,
          areas: initialAreas,
          skills: initialSkills,
        });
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
  useEffect(() => {
    if (!cnicFront) {
      setCnicFrontPreview(null);
      return;
    }

    const previewUrl = URL.createObjectURL(cnicFront);
    setCnicFrontPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [cnicFront]);

  useEffect(() => {
    if (!cnicBack) {
      setCnicBackPreview(null);
      return;
    }

    const previewUrl = URL.createObjectURL(cnicBack);
    setCnicBackPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [cnicBack]);

  useEffect(() => {
    if (!expCert) {
      setExpCertPreview(null);
      return;
    }

    const previewUrl = URL.createObjectURL(expCert);
    setExpCertPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [expCert]);

  useEffect(() => {
    let isMounted = true;

    const loadVerificationStatus = async () => {
      try {
        const response = await getTechnicianVerificationStatus();

        if (isMounted) {
          setVerification(response.verification);
        }
      } catch (error) {
        if (isMounted) {
          setVerificationError(
            error.response?.data?.message ||
              "Unable to load verification status.",
          );
        }
      }
    };

    loadVerificationStatus();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
  const handleBeforeUnload = (event) => {
    if (!hasUnsavedChanges()) return;

    event.preventDefault();
    event.returnValue = "";
  };

  window.addEventListener("beforeunload", handleBeforeUnload);

  return () => {
    window.removeEventListener("beforeunload", handleBeforeUnload);
  };
}, [
  city,
  selectedAreas,
  selectedSkills,
  cnicFront,
  cnicBack,
  expCert,
  profilePhoto,
  initialProfile,
]);

useEffect(() => {
  const handleLinkClick = (event) => {
    // Only handle normal left-clicks.
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const link = event.target.closest("a[href]");

    if (!link || link.target === "_blank" || link.hasAttribute("download")) {
      return;
    }

    const targetUrl = new URL(link.href, window.location.href);

    // Ignore external links and links to the current page.
    if (
      targetUrl.origin !== window.location.origin ||
      targetUrl.pathname === window.location.pathname
    ) {
      return;
    }

    if (hasUnsavedChanges()) {
      const shouldLeave = window.confirm(
        "You have unsaved changes. Are you sure you want to leave this page?",
      );

      if (!shouldLeave) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };

  document.addEventListener("click", handleLinkClick, true);

  return () => {
    document.removeEventListener("click", handleLinkClick, true);
  };
}, [
  city,
  selectedAreas,
  selectedSkills,
  cnicFront,
  cnicBack,
  expCert,
  profilePhoto,
  initialProfile,
]);
  const currentAreas =
    city === "Islamabad" ? ISLAMABAD_AREAS : RAWALPINDI_AREAS;

  const getDocumentStatus = (documentType) => {
    return verification.documents.find(
      (document) => document.documentType === documentType,
    );
  };
  const renderSavedDocumentPreview = (documentType) => {
    const document = getDocumentStatus(documentType);

    if (!document?.previewUrl) return null;

    const isPdf = document.format === "pdf";

    return (
      <div className="mt-3">
        {isPdf ? (
          <iframe
            src={document.previewUrl}
            title={`${documentType} saved preview`}
            className="h-64 w-full rounded-lg border border-line"
          />
        ) : (
          <img
            src={document.previewUrl}
            alt={`${documentType} saved preview`}
            className="h-40 w-auto rounded-lg border border-line object-contain"
          />
        )}
        <p className="mt-2 text-xs text-muted">Previously saved document</p>
      </div>
    );
  };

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

  const hasProfileChanges = () => {
    if (!initialProfile) return false;

    return (
      city !== initialProfile.city ||
      JSON.stringify(selectedAreas) !== JSON.stringify(initialProfile.areas) ||
      JSON.stringify(selectedSkills) !== JSON.stringify(initialProfile.skills)
    );
  };

  const hasDocumentChanges = () => {
  return Boolean(cnicFront || cnicBack || expCert || profilePhoto);
};

const hasUnsavedChanges = () => {
  return hasProfileChanges() || hasDocumentChanges();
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
    setVerificationError("");

    try {
      // 1. Save profile information.
      await updateMyProfile({
        serviceCity: city,
        serviceAreas: selectedAreas,
        skills: selectedSkills,
      });

      // 2. Prepare selected documents for upload.
      const documentsToUpload = [
        {
          documentType: "CNIC_FRONT",
          file: cnicFront,
        },
        {
          documentType: "CNIC_BACK",
          file: cnicBack,
        },
        {
          documentType: "POLICE_VERIFICATION_CERTIFICATE",
          file: expCert,
        },
      ].filter((document) => document.file);

      // 3. Upload selected documents.
      for (const document of documentsToUpload) {
        await uploadTechnicianDocument(document.documentType, document.file);
      }

      // 4. Refresh verification status.
      const statusResponse = await getTechnicianVerificationStatus();
      setVerification(statusResponse.verification);

      // 5. Clear temporary document selections.
      setCnicFront(null);
      setCnicBack(null);
      setExpCert(null);

      setSaveSuccess("Your changes have been saved successfully.");
    } catch (error) {
      setSaveError(
        error.response?.data?.message ||
          "Unable to save your changes. Please try again.",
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
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-brand">
                      {cnicFront.name}
                    </p>

                    {cnicFrontPreview &&
                      cnicFront.type.startsWith("image/") && (
                        <img
                          src={cnicFrontPreview}
                          alt="CNIC Front Preview"
                          className="mt-3 h-40 w-auto rounded-lg border border-line object-contain"
                        />
                      )}

                    {cnicFront.type === "application/pdf" && (
                      <p className="text-sm text-muted">
                        PDF document selected: {cnicFront.name}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <span className="text-2xl">🪪</span>
                    <p className="mt-2 text-sm text-muted">
                      Click to upload front
                    </p>
                  </>
                )}
                {!cnicFront && renderSavedDocumentPreview("CNIC_FRONT")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files[0] || null;
                    setCnicFront(file);
                  }}
                />
              </label>
              <p className="mt-2 text-sm font-medium text-muted">
                Status:{" "}
                {getDocumentStatus("CNIC_FRONT")?.status || "Not uploaded"}
              </p>

              {getDocumentStatus("CNIC_FRONT")?.rejectionReason && (
                <p className="mt-1 text-sm text-red-500">
                  Reason: {getDocumentStatus("CNIC_FRONT").rejectionReason}
                </p>
              )}
            </div>
            {/* Back */}
            <div>
              <p className="mb-2 text-sm font-semibold text-ink">Back Side</p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page p-6 text-center hover:border-brand transition-colors">
                {cnicBack ? (
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-brand">
                      {cnicBack.name}
                    </p>

                    {cnicBackPreview && cnicBack.type.startsWith("image/") && (
                      <img
                        src={cnicBackPreview}
                        alt="CNIC Back Preview"
                        className="mt-3 h-40 w-auto rounded-lg border border-line object-contain"
                      />
                    )}

                    {cnicBack.type === "application/pdf" && (
                      <p className="text-sm text-muted">
                        PDF document selected: {cnicBack.name}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <span className="text-2xl">🪪</span>
                    <p className="mt-2 text-sm text-muted">
                      Click to upload back
                    </p>
                  </>
                )}
                {!cnicBack && renderSavedDocumentPreview("CNIC_BACK")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files[0] || null;
                    setCnicBack(file);
                  }}
                />
              </label>

              <p className="mt-2 text-sm font-medium text-muted">
                Status:{" "}
                {getDocumentStatus("CNIC_BACK")?.status || "Not uploaded"}
              </p>

              {getDocumentStatus("CNIC_BACK")?.rejectionReason && (
                <p className="mt-1 text-sm text-red-500">
                  Reason: {getDocumentStatus("CNIC_BACK").rejectionReason}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Police Verification Certificate */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-xl font-bold text-navy">
            Police Verification Certificate
          </h2>
          <p className="text-sm text-muted">
            Upload your police verification certificate. This document is
            required for technician verification.
          </p>
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page p-6 text-center hover:border-brand transition-colors">
            {expCert ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-brand">{expCert.name}</p>

                {expCertPreview && expCert.type.startsWith("image/") && (
                  <img
                    src={expCertPreview}
                    alt="Police Verification Certificate Preview"
                    className="mt-3 h-40 w-auto rounded-lg border border-line object-contain"
                  />
                )}

                {expCert.type === "application/pdf" && (
                  <p className="text-sm text-muted">
                    PDF document selected: {expCert.name}
                  </p>
                )}
              </div>
            ) : (
              <>
                <span className="text-2xl">📄</span>
                <p className="mt-2 text-sm text-muted">
                  Click to upload police verification certificate
                </p>
                <p className="text-xs text-muted mt-1">PDF, JPG, or PNG</p>
              </>
            )}
            {!expCert &&
              renderSavedDocumentPreview("POLICE_VERIFICATION_CERTIFICATE")}
            <input
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files[0] || null;
                setExpCert(file);
              }}
            />
          </label>

          <p className="mt-2 text-sm font-medium text-muted">
            Status:{" "}
            {getDocumentStatus("POLICE_VERIFICATION_CERTIFICATE")?.status ||
              "Not uploaded"}
          </p>

          {getDocumentStatus("POLICE_VERIFICATION_CERTIFICATE")
            ?.rejectionReason && (
            <p className="mt-1 text-sm text-red-500">
              Reason:{" "}
              {
                getDocumentStatus("POLICE_VERIFICATION_CERTIFICATE")
                  .rejectionReason
              }
            </p>
          )}
        </div>
        {/* Interview Details */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-3">
          <h2 className="text-xl font-bold text-navy">Interview Details</h2>

          <div>
            <p className="text-sm font-medium text-muted">Interview Status</p>
            <p className="mt-1 font-semibold text-navy">
              {verification.interview?.status || "PENDING"}
            </p>
          </div>

          {verification.interview?.scheduledAt && (
            <div>
              <p className="text-sm font-medium text-muted">
                Scheduled Date & Time
              </p>
              <p className="mt-1 font-semibold text-navy">
                {new Date(verification.interview.scheduledAt).toLocaleString()}
              </p>
            </div>
          )}

          {verification.interview?.meetingUrl && (
            <div>
              <p className="text-sm font-medium text-muted">Meeting Link</p>
              <a
                href={verification.interview.meetingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand underline break-all"
              >
                Join Interview
              </a>
            </div>
          )}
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
            {isSaving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
