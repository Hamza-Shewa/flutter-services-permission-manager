import 'router.dart';
import 'sheets.dart';

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => Column(children: [
        // The sheet shows a page that is a route of its own; `routeName` is only a label.
        TextButton(
          onPressed: () => context.showSheet(const VerifyEmailPage(), routeName: AppRoute.otp.toPath),
          child: const Text('Verify email'),
        ),
        TextButton(
          onPressed: () => context.showSheet(const PinSheet(), routeName: AppRoute.otp.toPath),
          child: const Text('Pin'),
        ),
        TextButton(
          onPressed: () => showOtpSheet(context, (code) => context.go(AppRoute.done.toPath)),
          child: const Text('Otp'),
        ),
        // Opening the dialog is not going to the OTP sheet: that happens when the user confirms.
        TextButton(
          onPressed: () {
            context.showConfirmDialog(
              message: 'Send?',
              onConfirm: () {
                context.showSheet(OtpPage(onConfirm: (code) {}), routeName: AppRoute.otp.toPath);
              },
            );
          },
          child: const Text('Send'),
        ),
        TextButton(
          onPressed: () => context.showConfirmDialog(message: 'Leave?', onConfirm: () => context.push(AppRoute.transfer.toPath)),
          child: const Text('Leave'),
        ),
        TextButton(
          onPressed: () => showPicker(context, onPicked: (index) => context.push(AppRoute.transfer.toPath)),
          child: const Text('Pick'),
        ),
        TextButton(onPressed: () => context.showErrorDialog('Nope'), child: const Text('Fail')),
        // A dialog built in place: what its button opens is not what the dialog shows.
        TextButton(
          onPressed: () => showDialog(
            context: context,
            builder: (_) => AlertDialog(actions: [
              TextButton(onPressed: () => context.showSheet(const PinSheet()), child: const Text('Pin')),
            ]),
          ),
          child: const Text('Ask'),
        ),
      ]);
}

class VerifyEmailPage extends StatelessWidget {
  const VerifyEmailPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class DonePage extends StatelessWidget {
  const DonePage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class TransferPage extends StatelessWidget {
  const TransferPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
