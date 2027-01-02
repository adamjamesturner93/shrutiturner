import Link from "next/link";
import { AdminLayout } from "@/components/admin-layout";
import { CleanUpButton } from "@/components/admin/clean-up-button";
import { AppPageHeader } from "@/components/app-surface";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { getDeletionReport } from "@/lib/privacy/deletion-report";

type Report = Awaited<ReturnType<typeof getDeletionReport>>;

const day = (date: Date) =>
  date.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });

function Status({ report }: { report: Report }) {
  const { on, lastRun, checkedAt } = report;
  return (
    <div className="bg-background space-y-2 rounded-lg border p-5" role="status">
      <p className="text-lg font-medium">
        {on ? "Clean-up is on" : "Clean-up is off, so nothing is being deleted"}
      </p>
      <p className="text-muted-foreground text-sm">
        {on
          ? "It runs every morning."
          : "It runs every morning, but only counts what would be deleted, so that you can check it first."}{" "}
        {checkedAt ? `Last checked on ${day(checkedAt)}.` : "It hasn't run yet."}
      </p>
      {lastRun?.failed ? (
        <p className="text-destructive text-sm">
          The run on {day(lastRun.at)} had a problem. Anything left over is tried again the next
          morning.
        </p>
      ) : null}
    </div>
  );
}

function NeedsYou({ problems, tasks }: Pick<Report, "problems" | "tasks">) {
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Needs you</h2>
      </CardHeader>
      <CardContent>
        {problems.length || tasks.length ? (
          <ul className="space-y-3">
            {tasks.map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="font-medium">
                    {task.service}: {task.instruction}
                  </p>
                  <p className="text-muted-foreground text-sm break-all">
                    {[task.name, task.email].filter(Boolean).join(" · ")} · since{" "}
                    {day(task.createdAt)}
                  </p>
                </div>
                <CleanUpButton
                  action="finish-task"
                  id={task.id}
                  label="Mark as done"
                  description={`${task.service}, ${task.name || task.email}`}
                  done="Done. Their name and email have been removed from this list."
                />
              </li>
            ))}
            {problems.map((problem) => (
              <li
                key={problem.userId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="font-medium">
                    {problem.bounced
                      ? "A warning email came back"
                      : "A warning email couldn't be sent"}
                  </p>
                  <p className="text-muted-foreground text-sm break-all">
                    <Link className="underline" href={`/admin/members/${problem.userId}`}>
                      {problem.name}
                    </Link>{" "}
                    · {problem.email}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    Their account won&apos;t be deleted until they&apos;ve been warned. Check the
                    address, then start again. Or delete the account from their profile.
                  </p>
                </div>
                <CleanUpButton
                  action="restart-warnings"
                  id={problem.userId}
                  label="Start again"
                  description={`warnings for ${problem.name}`}
                  done="They'll be warned again tomorrow morning."
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">Nothing at the moment.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Rules({ rules, on }: Pick<Report, "rules" | "on">) {
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">What goes, and when</h2>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Information</TableHead>
              <TableHead scope="col" className="text-right whitespace-normal">
                {on ? "Due at last check" : "Would go now"}
              </TableHead>
              <TableHead scope="col" className="text-right whitespace-normal">
                Done in 30 days
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.map((rule) => (
              <TableRow key={rule.rule}>
                <TableHead scope="row" className="h-auto py-2 whitespace-normal">
                  {rule.name}
                  <span className="text-muted-foreground block text-sm font-normal">
                    {rule.when}
                  </span>
                </TableHead>
                <TableCell className="text-right">{rule.due ?? "–"}</TableCell>
                <TableCell className="text-right">{rule.deleted ?? "–"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-muted-foreground mt-4 text-sm">
          Nothing goes while someone has coaching, a booking, an unused gift or a{" "}
          <Link className="underline" href="/admin/private-records">
            legal hold
          </Link>
          . Full payment records stay in Stripe.
        </p>
      </CardContent>
    </Card>
  );
}

function Inactive({ report }: { report: Report }) {
  const { inactive, inactiveTotal } = report;
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Inactive accounts</h2>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-muted-foreground text-sm">
          People who haven&apos;t logged in for 6 months and have nothing booked, paid for or open.
          Logging in takes them off this list.
        </p>
        {inactive.length ? (
          <ul className="divide-y">
            {inactive.map((user) => (
              <li key={user.id} className="space-y-1 py-3">
                <Link className="font-medium underline" href={`/admin/members/${user.id}`}>
                  {user.name}
                </Link>
                <p className="text-muted-foreground text-sm">
                  Last active {day(user.lastActive)}. Health information goes on{" "}
                  {day(user.healthDueOn)}.{" "}
                  {user.warnedFor
                    ? `They've been warned that their account goes on ${day(user.warnedFor)}.`
                    : `Account goes on ${day(user.accountDueOn)}, after two warnings.`}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">Nobody at the moment.</p>
        )}
        {inactiveTotal > inactive.length ? (
          <p className="text-sm">
            Showing the {inactive.length} longest inactive, of {inactiveTotal}.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PolicyEmail({ left }: { left: number }) {
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Tell people about the new Privacy Policy</h2>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground min-w-0 flex-1 basis-60 text-sm">
          {left === 1 ? "1 person hasn't" : `${left} people haven't`} been emailed yet. Each person
          gets one email. Up to 100 are sent at a time, so press it again if any are left.
        </p>
        <CleanUpButton
          action="email-policy"
          label="Send the email"
          description="new Privacy Policy"
          done="Sent. Anyone left is still shown here."
        />
      </CardContent>
    </Card>
  );
}

export function AdminDataCleanUp({
  report,
  policyEmailsLeft,
}: {
  report: Report;
  policyEmailsLeft: number;
}) {
  return (
    <AdminLayout title="Data clean-up">
      <div className="space-y-6">
        <AppPageHeader
          eyebrow="Privacy"
          title="Data clean-up"
          description="How long the website keeps people's information, and what's due to go."
        />
        <Status report={report} />
        {policyEmailsLeft ? <PolicyEmail left={policyEmailsLeft} /> : null}
        <NeedsYou problems={report.problems} tasks={report.tasks} />
        <Rules rules={report.rules} on={report.on} />
        <Inactive report={report} />
      </div>
    </AdminLayout>
  );
}
