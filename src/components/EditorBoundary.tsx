import { Component, type ReactNode } from 'react'

interface Props {
  /** A new value (another note opened) clears a previous failure. */
  resetKey: string | null
  /** Called once per failure, after the editor is gone: keep its text and close it. */
  onError: (error: unknown) => void
  children: ReactNode
}

/**
 * Catches an error thrown while the note editor renders, so one bad render doesn't blank the whole
 * app. The notebook saves the newest draft, closes the editor and says so (Notebook `editorCrashed`).
 */
export class EditorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Note editor failed', error)
    this.props.onError(error)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
