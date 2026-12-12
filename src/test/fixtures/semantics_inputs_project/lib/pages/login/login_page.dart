import 'package:flutter/material.dart';
import 'package:pin_code_fields/pin_code_fields.dart';
import 'package:pinput/pinput.dart';
import 'package:sms_autofill/sms_autofill.dart';

import '../../models/menu_model.dart';
import '../../widgets/otp_box.dart';

part 'components/otp_field.dart';
part 'components/submit_button.dart';

class LoginPage extends StatelessWidget {
  const LoginPage({super.key, required this.controller});

  final TextEditingController controller;

  List<MenuModel> menu() => [
        MenuModel(title: 'help', onTap: () {}),
        BadgeModel(title: 'offers', onTap: () {}),
      ];

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Pinput(length: 6, onCompleted: (code) {}),
        PinFieldAutoFill(codeLength: 6, onCodeChanged: (code) {}),
        PinCodeTextField(appContext: context, length: 6, controller: controller),
        ExpansionTile(title: const Text('More'), children: const []),
        const _OtpField(),
        _SubmitButton(onPressed: () {}),
        OtpBox(semanticsIdentifier: 'login.otp_box', useIOS: false, onChanged: (value) {}),
      ],
    );
  }
}
