import { useState } from "react";
import { createPortal } from "react-dom";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import { DialogComponent } from "@syncfusion/ej2-react-popups";
import { dismissWelcome, GITHUB_LOGIN_RE, readGithubLogin, saveGithubLogin } from "./staffProfile";
import "./WelcomeDialog.css";

const VISION_URL = "https://github.com/codeplatoon-devops/aico-transformation/blob/main/docs/vision.md";
const CONTRIBUTING_URL = "https://github.com/codeplatoon-devops/aico-transformation/blob/main/CONTRIBUTING.md";

interface WelcomeDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function WelcomeDialog({ open, onClose }: WelcomeDialogProps) {
  const [login, setLogin] = useState(readGithubLogin);
  const [error, setError] = useState("");

  const finish = () => {
    const trimmed = login.trim();
    if (trimmed && !GITHUB_LOGIN_RE.test(trimmed)) {
      setError("Use a GitHub username: letters, numbers, and single hyphens.");
      return;
    }
    saveGithubLogin(trimmed);
    dismissWelcome();
    onClose();
  };

  return createPortal(
    <DialogComponent
      width="560px"
      isModal
      showCloseIcon
      closeOnEscape
      visible={open}
      cssClass="aico-welcome"
      header="Welcome to AICO Transformation"
      close={finish}
      target={document.body}
    >
      <div className="aico-welcome-body">
        <p>
          Code Platoon tools live in many places: Slack, Google Docs, Zoom, the AWS study helper,
          Instructor Tools, and CodeBuddy. This portal is the one place those pieces come together.
        </p>
        <h3>How work gets added</h3>
        <p>
          Leadership files a ticket on this board. The team builds that ticket, then the next one.
          New features arrive as familiar work, not as a pile of tools nobody has used yet.
          GitHub Issues and the GitHub Project are the official record. This board is the view.
        </p>
        <h3>How it is built</h3>
        <p>
          Vite, React, and Syncfusion for the interface. AWS Amplify hosts the portal.
          Cognito and the API are CDK. CodeBuddy runs on Amazon Bedrock. New screens use
          Syncfusion components the way the vendor documents them.
        </p>
        <h3>Who it is for</h3>
        <p>
          Instructors and teaching assistants today. Student views come later, as tickets,
          and student data is not in scope.
        </p>
        <label className="aico-welcome-login">
          Your GitHub username
          <input
            value={login}
            placeholder="Shown in the assignee list after you sign in"
            maxLength={39}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setLogin(event.target.value);
              setError("");
            }}
          />
        </label>
        <p className="aico-welcome-note">
          Saving this adds you to the assignee list on this browser. Repository collaborators
          appear for everyone. You can leave it blank and set it later.
        </p>
        {error ? (
          <p className="aico-welcome-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="aico-welcome-actions">
          <ButtonComponent cssClass="e-primary" content="Go to the board" onClick={finish} />
          <a href={VISION_URL}>Read the vision</a>
          <a href={CONTRIBUTING_URL}>How features are added</a>
        </div>
      </div>
    </DialogComponent>,
    document.body,
  );
}
