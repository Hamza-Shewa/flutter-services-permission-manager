import 'router.dart';

extension Sheets on BuildContext {
  // Shows whatever widget it is given.
  Future<void> showSheet(Widget content, {String? routeName}) => showModalBottomSheet(
        context: this,
        routeSettings: RouteSettings(name: routeName),
        builder: (_) => content,
      );

  // Shows a fixed dialog; what happens next is up to the caller's callback.
  Future<void> showConfirmDialog({required String message, required VoidCallback onConfirm}) =>
      showDialog(context: this, builder: (_) => ConfirmDialog(message: message, onConfirm: onConfirm));

  // Shows a message and nothing else.
  Future<void> showErrorDialog(String message) =>
      showDialog(context: this, builder: (_) => ErrorDialog(message: message));
}

// Takes no page widget: the sheet it shows is fixed.
void showOtpSheet(BuildContext context, void Function(String) onConfirm) {
  context.showSheet(OtpPage(onConfirm: onConfirm), routeName: AppRoute.otp.toPath);
}

// Shows no project widget at all.
void showPicker(BuildContext context, {required ValueChanged<int> onPicked}) {
  showModalBottomSheet(
    context: context,
    builder: (_) => ListView(children: [ListTile(onTap: () => onPicked(1))]),
  );
}

class ConfirmDialog extends StatelessWidget {
  const ConfirmDialog({super.key, required this.message, required this.onConfirm});
  final String message;
  final VoidCallback onConfirm;
  @override
  Widget build(BuildContext context) => TextButton(onPressed: onConfirm, child: Text(message));
}

class ErrorDialog extends StatelessWidget {
  const ErrorDialog({super.key, required this.message});
  final String message;
  @override
  Widget build(BuildContext context) => Text(message);
}

class OtpPage extends StatelessWidget {
  const OtpPage({super.key, required this.onConfirm});
  final void Function(String) onConfirm;
  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(onPressed: () => onConfirm('1234'), child: const Text('Confirm')),
        TextButton(onPressed: () => context.go(AppRoute.done.toPath), child: const Text('Skip')),
      ]);
}

class PinSheet extends StatelessWidget {
  const PinSheet({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
